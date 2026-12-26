//! Pure scheduling rules shared by desktop clients. No network or UI dependencies.
use std::time::Duration;

#[derive(Debug, PartialEq, Eq)]
pub enum Trigger {
    Open,
    Publication,
    Manual,
    Idle,
}

/// One instance per opened library. Times are monotonic offsets from this open.
/// Only user input arms an idle deadline. Polling and remote changes never do.
#[derive(Debug)]
pub struct SyncGate {
    idle_after: Duration,
    deadline: Option<Duration>,
    active: bool,
    manual_pending: bool,
    publication_pending: bool,
}

impl SyncGate {
    /// Opening an authenticated library starts one pass immediately.
    pub fn open(idle_after: Duration) -> (Self, Trigger) {
        (
            Self {
                idle_after,
                deadline: None,
                active: true,
                manual_pending: false,
                publication_pending: false,
            },
            Trigger::Open,
        )
    }

    pub fn user_input(&mut self, now: Duration) {
        self.deadline = Some(now.saturating_add(self.idle_after));
    }

    pub fn set_idle_after(&mut self, idle_after: Duration, now: Duration) {
        self.idle_after = idle_after;
        if self.deadline.is_some() {
            self.user_input(now);
        }
    }

    /// A completed local metadata batch can produce revisions after the
    /// user's one idle pass. Publish once, preserving unrelated input.
    pub fn publication(&mut self) -> Option<Trigger> {
        if self.active {
            self.publication_pending = true;
            return None;
        }
        self.active = true;
        Some(Trigger::Publication)
    }

    pub fn manual(&mut self) -> Option<Trigger> {
        self.deadline = None;
        if self.active {
            self.manual_pending = true;
            return None;
        }
        self.active = true;
        Some(Trigger::Manual)
    }

    /// The UI should arm a single timer, not poll periodically.
    pub fn next_deadline(&self) -> Option<Duration> {
        if self.active { None } else { self.deadline }
    }

    pub fn timer(&mut self, now: Duration) -> Option<Trigger> {
        if self.next_deadline().is_some_and(|due| now >= due) {
            self.deadline = None;
            self.active = true;
            return Some(Trigger::Idle);
        }
        None
    }

    /// Call on both success and error. The durable outbox belongs to the store.
    pub fn finished(&mut self, now: Duration) -> Option<Trigger> {
        assert!(self.active, "no sync in flight");
        self.active = false;
        let publish = std::mem::take(&mut self.publication_pending);
        if std::mem::take(&mut self.manual_pending) {
            self.manual()
        } else if publish {
            self.publication()
        } else {
            self.timer(now)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{SyncGate, Trigger::*};
    use std::time::Duration;
    fn t(seconds: u64) -> Duration {
        Duration::from_secs(seconds)
    }
    fn opened() -> SyncGate {
        let (mut gate, cause) = SyncGate::open(t(300));
        assert_eq!(cause, Open);
        assert_eq!(gate.finished(t(2)), None);
        gate
    }
    #[test]
    fn publication_coalesces_without_consuming_input_or_polling() {
        let mut gate = opened();
        gate.user_input(t(2));
        assert_eq!(gate.publication(), Some(Publication));
        assert_eq!(gate.publication(), None);
        assert_eq!(gate.publication(), None);
        assert_eq!(gate.finished(t(3)), Some(Publication));
        assert_eq!(gate.finished(t(4)), None);
        assert_eq!(gate.next_deadline(), Some(t(302)));
        assert_eq!(gate.timer(t(302)), Some(Idle));
        assert_eq!(gate.finished(t(303)), None);
        assert_eq!(gate.publication(), Some(Publication));
        assert_eq!(gate.finished(t(312)), None);
        assert_eq!(gate.next_deadline(), None);
    }
    #[test]
    fn open_then_leave_untouched() {
        let mut gate = opened();
        assert_eq!(gate.next_deadline(), None);
        assert_eq!(gate.timer(t(86_400)), None);
    }
    #[test]
    fn new_input_postpones_idle_and_continuous_idle_never_repeats() {
        let mut gate = opened();
        gate.user_input(t(10));
        gate.user_input(t(200));
        assert_eq!(gate.timer(t(310)), None);
        assert_eq!(gate.timer(t(499)), None);
        assert_eq!(gate.timer(t(500)), Some(Idle));
        assert_eq!(gate.finished(t(502)), None);
        assert_eq!(gate.timer(t(9999)), None);
        gate.user_input(t(10_000));
        assert_eq!(gate.timer(t(10_300)), Some(Idle));
    }
    #[test]
    fn manual_consumes_pending_idle_even_if_transfer_fails() {
        let mut gate = opened();
        gate.user_input(t(8));
        assert_eq!(gate.manual(), Some(Manual));
        assert_eq!(gate.finished(t(9)), None);
        assert_eq!(gate.timer(t(800)), None);
        assert_eq!(gate.manual(), Some(Manual));
    }
    #[test]
    fn coalesce_clicks_during_open_without_parallel_writes() {
        let (mut gate, _) = SyncGate::open(t(300));
        for _ in 0..10 {
            assert_eq!(gate.manual(), None);
        }
        assert_eq!(gate.finished(t(20)), Some(Manual));
        assert_eq!(gate.finished(t(40)), None);
    }
    #[test]
    fn edits_during_a_slow_pass_rearm_exactly_once() {
        let mut gate = opened();
        assert_eq!(gate.manual(), Some(Manual));
        gate.user_input(t(5));
        assert_eq!(gate.timer(t(320)), None);
        assert_eq!(gate.finished(t(500)), Some(Idle));
        assert_eq!(gate.finished(t(900)), None);
    }
    #[test]
    fn change_interval_during_sync_keeps_active_pass_and_edits() {
        let mut gate = opened();
        assert_eq!(gate.manual(), Some(Manual));
        gate.user_input(t(4));
        gate.set_idle_after(t(60), t(8));
        assert_eq!(gate.finished(t(30)), None);
        assert_eq!(gate.next_deadline(), Some(t(68)));
        assert_eq!(gate.timer(t(68)), Some(Idle));
        assert_eq!(gate.finished(t(80)), None);
    }
    #[test]
    fn only_the_active_device_is_rearmed() {
        let (mut a, mut b) = (opened(), opened());
        a.user_input(t(200));
        assert_eq!(a.timer(t(600)), Some(Idle));
        assert_eq!(b.timer(t(600)), None);
    }
}
