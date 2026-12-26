import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { Check, Copy, X } from "lucide-react";
import { copyText, err } from "./model";
import { defaultConfig, type Output } from "./semantic";
import {
  currentDefinition,
  isPaused,
  localTranslation,
  pauseTranslation,
  targetCode,
  type SelectionSettings,
} from "./translation";

// Project and TeX previews receive only local reading preferences.
// External translation is possible exclusively via the library reader prop.
export const SelectionContext = createContext<SelectionSettings>({
  language: defaultConfig.language,
  glossary: defaultConfig.glossary,
  autoTranslate: defaultConfig.autoTranslate,
});

// Anchor to the displayed text, not the window. Re-evaluate after a long
// translation arrives, after scrolling and when the adjacent chat is resized.
export function useSelectionPosition(
  source: RefObject<HTMLElement | null>,
  selected: unknown,
) {
  const popup = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = popup.current;
    const area = source.current?.closest(
      ".pageScroll, .projectPdf, .texScroll",
    );
    const parent = element?.offsetParent;
    if (!element || !parent || !area || !selected) return;
    const place = () => {
      const selection = window.getSelection();
      if (
        !selection?.rangeCount ||
        selection.isCollapsed ||
        !source.current?.contains(selection.anchorNode) ||
        !source.current.contains(selection.focusNode)
      )
        return;
      const text = selection.getRangeAt(0).getBoundingClientRect();
      const bounds = area.getBoundingClientRect();
      const origin = parent.getBoundingClientRect();
      const { width, height } = element.getBoundingClientRect();
      const left = text.left + (text.width - width) / 2;
      const below = bounds.bottom - text.bottom,
        above = text.top - bounds.top;
      const top =
        below >= height + 20 || below >= above
          ? text.bottom + 10
          : text.top - height - 10;
      element.style.left =
        Math.max(bounds.left + 10, Math.min(left, bounds.right - width - 10)) -
        origin.left +
        "px";
      element.style.top =
        Math.max(bounds.top + 10, Math.min(top, bounds.bottom - height - 10)) -
        origin.top +
        "px";
    };
    const observer = new ResizeObserver(place);
    observer.observe(element);
    observer.observe(area);
    area.addEventListener("scroll", place, { passive: true });
    document.addEventListener("selectionchange", place);
    place();
    return () => {
      observer.disconnect();
      area.removeEventListener("scroll", place);
      document.removeEventListener("selectionchange", place);
    };
  }, [source, selected]);
  return popup;
}

export type SendSelection = (text: string) => Promise<Output>;
type Props = {
  text: string;
  google?: SendSelection;
  close?: () => void;
  manual?: boolean;
};

function Result({ output }: { output: Output }) {
  const [copy, status] = useState("");
  return (
    <div className="translatedLine">
      <small>{output.model}</small>
      <span dir="auto">{output.text}</span>
      <button
        aria-label={"复制译文 · " + output.model}
        title={copy || "复制译文"}
        onClick={() =>
          void copyText(output.text)
            .then(() => status("已复制"))
            .catch(() => status("复制失败"))
        }
      >
        {copy === "已复制" ? <Check /> : <Copy />}
      </button>
      {copy === "复制失败" && <small role="alert">{copy}</small>}
    </div>
  );
}

// Selections during a long first launch collapse into the newest one.
let pending = Promise.resolve();

function TranslationBody({ text, google, close, manual = false }: Props) {
  const settings = useContext(SelectionContext);
  const { language, glossary, personal, autoTranslate, appleTranslation } =
    settings;
  const exact =
    (manual || autoTranslate) &&
    targetCode(language) === "zh-Hans" &&
    currentDefinition(text, settings);
  const [local, setLocal] = useState<Output | undefined>(() =>
    exact ? { model: "本机术语", version: "1", text: exact } : undefined,
  );
  const [message, show] = useState("");
  const [cloud, setCloud] = useState<Output>();
  const [failure, fail] = useState("");
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const [automatic, setAutomatic] = useState(
    () =>
      !exact &&
      (manual || (autoTranslate && !!appleTranslation && !isPaused(language))),
  );
  useEffect(() => {
    if (!automatic) return;
    let active = true;
    const timer = window.setTimeout(() => {
      pending = pending.then(async () => {
        if (!active) return;
        if (!manual && isPaused(language)) {
          setAutomatic(false);
          return;
        }
        try {
          const output = await localTranslation(text, {
            language,
            glossary,
            personal,
            appleTranslation,
          });
          if (active) setLocal(output);
        } catch (e) {
          if (!manual) pauseTranslation(language);
          if (active) show(err(e));
        }
      });
    }, 140);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [text, language, glossary, personal, appleTranslation, automatic]);

  async function send() {
    if (!google || sending.current) return;
    sending.current = true;
    setBusy(true);
    fail("");
    try {
      setCloud(await google(text));
    } catch (e) {
      fail(err(e));
    } finally {
      setBusy(false);
      sending.current = false;
    }
  }

  if (!local && !automatic && !google && !cloud && !busy && !failure)
    return null;
  return (
    <div className="selectionTranslation" aria-label="划词翻译">
      <div className="translationContent" role="status" aria-live="polite">
        {local ? (
          <Result output={local} />
        ) : (
          automatic && (
            <small>
              {message ? (
                <>
                  <span>{message}</span>{" "}
                  {!manual && "此语言自动翻译已暂停，手动翻译成功后恢复。"}
                </>
              ) : (
                "正在本机翻译…"
              )}
            </small>
          )
        )}
        {cloud && <Result output={cloud} />}
        {failure && <small role="alert">{failure}</small>}
      </div>
      {!cloud && (google || busy) && (
        <button
          className="googleSend"
          disabled={busy}
          title="仅向 Google Cloud 发送本次选段原文，可能计费"
          onClick={() => void send()}
        >
          {busy ? "Google 翻译中…" : "发送至 Google"}
        </button>
      )}
      {close && (
        <button title="关闭译文" aria-label="关闭译文" onClick={close}>
          <X />
        </button>
      )}
    </div>
  );
}

export function SelectionTranslation(props: Props) {
  const { language, glossary, personal, autoTranslate, appleTranslation } =
    useContext(SelectionContext);
  if (
    !props.text.trim() ||
    props.text.length > 8000 ||
    !/\p{L}/u.test(props.text)
  )
    return null;
  // A change of selection must discard both results immediately, even if a
  // previous asynchronous request finishes after the next render.
  return (
    <TranslationBody
      key={JSON.stringify([
        props.text,
        props.manual,
        language,
        glossary,
        personal,
        autoTranslate,
        appleTranslation,
      ])}
      {...props}
    />
  );
}
