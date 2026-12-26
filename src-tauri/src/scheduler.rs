use super::*;
use adatom_core::{SyncGate, Trigger};
use std::time::{Duration, Instant};

pub struct Scheduler {
    gate: SyncGate,
    start: Instant,
}

impl Scheduler {
    pub fn new(minutes: u32) -> Self {
        let (mut gate, _) = SyncGate::open(Duration::from_secs(60 * minutes as u64));
        gate.finished(Duration::ZERO);
        Self {
            gate,
            start: Instant::now(),
        }
    }
    pub fn set_idle(&mut self, minutes: u32) {
        self.gate.set_idle_after(
            Duration::from_secs(60 * minutes as u64),
            self.start.elapsed(),
        );
    }
    fn begin(&mut self, signal: &str) -> Result<Option<Trigger>> {
        let now = self.start.elapsed();
        Ok(match signal {
            "publication" => self.gate.publication(),
            "open" | "manual" => self.gate.manual(),
            "input" => {
                self.gate.user_input(now);
                None
            }
            "timer" => self.gate.timer(now),
            _ => anyhow::bail!("未知同步信号"),
        })
    }
    fn after(&self) -> Option<u64> {
        Some(
            self.gate
                .next_deadline()?
                .saturating_sub(self.start.elapsed())
                .as_millis() as u64
                + 1,
        )
    }
}

impl Library {
    fn schedule(&self) -> Result<std::sync::MutexGuard<'_, Scheduler>> {
        self.scheduler
            .lock()
            .map_err(|_| anyhow::anyhow!("同步调度不可用"))
    }

    pub fn sync(&self, signal: &str) -> Result<Value> {
        let mut next = self.schedule()?.begin(signal)?;
        let mut report = None;
        let mut error = None;
        while next.is_some() {
            // No UI lock is held during filesystem or provider I/O.
            let result = Store::open(&self.root).and_then(|mut s| s.sync_once());
            match result {
                Ok(r) => report = Some(r),
                Err(e) => error = Some(format!("{e:#}")),
            }
            let mut s = self.schedule()?;
            let now = s.start.elapsed();
            next = s.gate.finished(now);
        }
        Ok(json!({"after":self.schedule()?.after(),"report":report,"error":error}))
    }
}
