import {
  useLayoutEffect,
  useEffect,
  useRef,
  useState,
  createContext,
  useContext,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  Palette,
  Check,
  ChevronRight,
  Copy,
  Import,
  Trash2,
  RotateCcw,
  SunMoon,
} from "lucide-react";
import { localKey } from "./localKeys";
import { copyText, err } from "./model";
import { Modal } from "./Forms";
import {
  activeTheme,
  applyTheme,
  builtins,
  day,
  dusk,
  sample,
  parseTheme,
  maxThemeBytes,
  defaults,
  loadPrefs,
  install,
  writingLabels,
  writingPalette,
  writingRoles,
  type Theme,
  type ThemePrefs,
} from "./themes";
import "./themes.css";

const storage = () => localKey("themes-v1");
const read = () => {
  try {
    return loadPrefs(localStorage.getItem(storage()));
  } catch {
    return defaults;
  }
};
const Context = createContext<null | {
  prefs: ThemePrefs;
  set: (v: ThemePrefs) => void;
  night: boolean;
}>(null);
export function Appearance({ children }: { children: ReactNode }) {
  const [prefs, set] = useState(read);
  const [night, follow] = useState(
    () => window.matchMedia?.("(prefers-color-scheme: dark)")?.matches ?? false,
  );
  useEffect(() => {
    const watch = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!watch) return;
    const listener = () => follow(watch.matches);
    watch.addEventListener("change", listener);
    listener();
    return () => watch.removeEventListener("change", listener);
  }, []);
  useLayoutEffect(
    () => applyTheme(document.documentElement, prefs, night),
    [prefs, night],
  );
  return <Context value={{ prefs, set, night }}>{children}</Context>;
}
function Tile({
  theme: t,
  selected,
  pick,
  system = false,
}: {
  theme: Theme;
  selected: boolean;
  pick: () => void;
  system?: boolean;
}) {
  const c = t.colors;
  const left = system ? day.colors : c;
  const right = system ? dusk.colors : c;
  return (
    <button
      type="button"
      aria-label={system ? "跟随系统" : t.name}
      aria-pressed={selected}
      className="themeTile"
      onClick={pick}
    >
      <span
        aria-hidden="true"
        className="tileWindow"
        style={{
          background: c.surface,
          borderRadius: Math.min(11, t.radius || 7),
          borderColor: c.muted + "50",
        }}
      >
        <i style={{ background: left.quiet }}>
          <u style={{ background: left.brand }} />
          <u style={{ background: left.muted }} />
          <u style={{ background: left.muted }} />
        </i>
        <i style={{ color: c.ink }}>
          <b
            style={{
              fontFamily:
                t.readingFont === "serif" ? "Georgia,serif" : "inherit",
            }}
          >
            Aa
          </b>
          <u style={{ background: c.muted }} />
          <u style={{ background: c.muted }} />
        </i>
        <i style={{ background: right.tint }}>
          <u style={{ background: right.brand }} />
        </i>
      </span>
      <span>
        {system && <SunMoon />}
        {system ? "跟随系统" : t.name}
        {selected && <Check />}
      </span>
    </button>
  );
}
function WritingPalette({
  theme,
  prefs,
  update,
}: {
  theme: Theme;
  prefs: ThemePrefs;
  update: (p: ThemePrefs) => void;
}) {
  const { mode } = theme;
  const { requested, resolved } = writingPalette(theme, prefs);
  const custom = prefs.writing?.[mode];
  const adjusted = writingRoles.filter(
    (role) => custom?.[role] && requested[role] !== resolved[role],
  );
  const modeName = mode === "dark" ? "深色" : "浅色";
  return (
    <details className="writingPalette">
      <summary>
        <ChevronRight aria-hidden="true" />
        <strong>写作配色</strong>
        <small>{modeName}</small>
        <span className="spacer" />
        {writingRoles.map((role) => (
          <i
            key={role}
            aria-hidden="true"
            style={{ background: resolved[role] }}
          />
        ))}
      </summary>
      <div className="syntaxGrid">
        {writingRoles.map((role) => (
          <label key={role}>
            <input
              type="color"
              aria-label={writingLabels[role] + "颜色"}
              value={custom?.[role] ?? resolved[role]}
              onChange={(e) => {
                const value = e.currentTarget.value;
                if (/^#[0-9a-f]{6}$/i.test(value))
                  update({
                    ...prefs,
                    writing: {
                      ...prefs.writing,
                      [mode]: { ...custom, [role]: value },
                    },
                  });
              }}
            />
            {writingLabels[role]}
          </label>
        ))}
      </div>
      <div className="syntaxNote">
        <small role="status">
          {adjusted.length
            ? "已自动调整" +
              adjusted.map((role) => writingLabels[role]).join("、") +
              "的明暗，以便在当前背景上阅读。"
            : "浅色和深色分别保存在本机，点击色块即可预览。"}
        </small>
        <button
          type="button"
          className="plain"
          disabled={!custom}
          onClick={() => {
            const writing = { ...prefs.writing };
            delete writing[mode];
            update({
              ...prefs,
              writing: Object.keys(writing).length ? writing : undefined,
            });
          }}
        >
          <RotateCcw />
          恢复{modeName}配色
        </button>
      </div>
    </details>
  );
}
export function Themes() {
  const ctx = useContext(Context);
  const [draft, edit] = useState<ThemePrefs>();
  const [candidate, stage] = useState<Theme>();
  const [remove, confirm] = useState("");
  const [info, report] = useState("");
  const [problem, fail] = useState("");
  const serial = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const preview = draft || ctx?.prefs;
  const night = !!ctx?.night;
  useLayoutEffect(() => {
    if (!draft || !ctx) return;
    const root = document.documentElement;
    applyTheme(root, draft, night);
    return () => applyTheme(root, ctx.prefs, night);
  }, [draft, night, ctx?.prefs]);
  if (!ctx || !preview) return null;
  const current = activeTheme(preview, night);
  const plugin = preview.installed.find((t) => t.id === preview.current);
  function clear() {
    serial.current++;
    report("");
    fail("");
    confirm("");
    stage(undefined);
  }
  const close = () => {
    clear();
    edit(undefined);
  };
  const select = (id: string) => {
    clear();
    edit({ ...preview!, current: id });
  };
  function accept(t: Theme) {
    try {
      edit(install(preview!, t));
      clear();
      report("已预览 " + t.name + " · 应用后在此设备保留");
    } catch (e) {
      fail(err(e));
    }
  }
  async function upload(file?: File) {
    if (!file) return;
    clear();
    const generation = serial.current;
    try {
      if (!file.name.toLowerCase().endsWith(".json"))
        throw Error("请选择 JSON 主题文件");
      if (!file.size || file.size > maxThemeBytes)
        throw Error("文件为空或超过 32 KiB");
      const bytes = await file.arrayBuffer();
      if (serial.current !== generation) return;
      const t = parseTheme(
        new TextDecoder("utf-8", { fatal: true }).decode(bytes),
      );
      if (preview!.installed.some((x) => x.id === t.id)) stage(t);
      else accept(t);
    } catch (e) {
      if (serial.current === generation) fail(err(e));
    }
  }
  function save() {
    try {
      if (!draft || !ctx) return;
      localStorage.setItem(storage(), JSON.stringify(draft));
      ctx.set(draft);
      close();
    } catch {
      fail("本机未能保存主题，请检查存储空间或取消预览。");
    }
  }
  return (
    <>
      <button
        className="themeMenu"
        type="button"
        aria-label="主题"
        onClick={() => {
          clear();
          edit(ctx.prefs);
        }}
      >
        <Palette />
        <b>主题</b>
        <span className="spacer" />
        <i style={{ background: current.colors.brand }} />
        <small>
          {ctx.prefs.current === "system"
            ? "跟随系统"
            : activeTheme(ctx.prefs, night).name}
        </small>
        <ChevronRight />
      </button>
      {draft &&
        createPortal(
          <Modal title="主题" close={close} large>
            <div className="formBody themeStudio">
              <div className="themeGrid">
                <Tile
                  system
                  theme={activeTheme(defaults, night)}
                  selected={draft.current === "system"}
                  pick={() => select("system")}
                />
                {[...builtins, ...draft.installed].map((t) => (
                  <Tile
                    key={t.id}
                    theme={t}
                    selected={draft.current === t.id}
                    pick={() => select(t.id)}
                  />
                ))}
              </div>
              <div className="themePreview">
                <div>
                  <small>阅读预览</small>
                  <p>
                    温度改变了表面扩散的主导路径。
                    <br />
                    Surface diffusion at equilibrium.
                  </p>
                </div>
                <div>
                  <small>编辑器预览</small>
                  <code aria-label="写作配色预览">
                    <span className="srcComment">% 能量与质量</span>
                    <br />
                    <span className="srcCommand">{"\\begin"}</span>
                    <span className="srcArgument">{"{equation}"}</span>
                    <br />
                    <span className="srcMath">E = mc^</span>
                    <span className="srcNumber">2</span>{" "}
                    <span className="srcCommand">{"\\label"}</span>
                    <span className="srcReference">{"{eq:E}"}</span>
                    <br />
                    <span className="srcCommand">{"\\end"}</span>
                    <span className="srcArgument">{"{equation}"}</span>
                  </code>
                </div>
              </div>
              <div className="themeSizes">
                {(["readingSize", "editorSize"] as const).map((k) => (
                  <label key={k}>
                    <span>
                      {k === "editorSize" ? "源码字号" : "阅读字号"}
                      <output aria-hidden="true">{draft[k]} px</output>
                    </span>
                    <input
                      aria-label={k === "editorSize" ? "源码字号" : "阅读字号"}
                      aria-valuetext={draft[k] + " px"}
                      type="range"
                      min={12}
                      max={20}
                      value={draft[k]}
                      onChange={(e) =>
                        edit({ ...draft, [k]: Number(e.target.value) })
                      }
                    />
                  </label>
                ))}
              </div>
              <WritingPalette theme={current} prefs={draft} update={edit} />
              <div className="themePluginBar">
                <strong>主题插件</strong>
                <span className="spacer" />
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await copyText(JSON.stringify(plugin || sample, null, 2));
                      report(
                        plugin
                          ? "已复制主题 JSON"
                          : "已复制可用的靛蓝示例，保存为 .json 即可导入",
                      );
                    } catch (e) {
                      fail(err(e));
                    }
                  }}
                >
                  <Copy />
                  {plugin ? "复制主题" : "复制示例"}
                </button>
                <button
                  type="button"
                  className="plain"
                  onClick={() => input.current?.click()}
                >
                  <Import />
                  导入主题
                </button>
                <input
                  hidden
                  ref={input}
                  aria-label="选择 JSON 主题"
                  type="file"
                  accept=".json,application/json"
                  onChange={(e) => {
                    void upload(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
              </div>
              <small>
                仅在本机使用。支持不超过 32 KiB 的 JSON
                配色文件，不加载脚本和外部资源。原始 PDF 和导出文件保持原样。
              </small>
              {plugin && !candidate && (
                <div className="themePluginBar">
                  <small>
                    {[plugin.id, plugin.version, plugin.author]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                  <span className="spacer" />
                  {remove === plugin.id ? (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          clear();
                          edit({
                            ...draft,
                            current: "system",
                            installed: draft.installed.filter(
                              (v) => v.id !== plugin.id,
                            ),
                          });
                          report("待移除 · 取消可恢复");
                        }}
                      >
                        确认移除
                      </button>
                      <button type="button" onClick={() => confirm("")}>
                        保留
                      </button>
                    </>
                  ) : (
                    <button onClick={() => confirm(plugin.id)} type="button">
                      <Trash2 />
                      移除
                    </button>
                  )}
                </div>
              )}
              {candidate && (
                <div className="themePluginBar">
                  <small>
                    已安装同 ID 的主题，替换为 {candidate.name}{" "}
                    {candidate.version}？
                  </small>
                  <button
                    type="button"
                    className="accent"
                    onClick={() => accept(candidate)}
                  >
                    替换并预览
                  </button>
                  <button type="button" onClick={clear}>
                    保留原版
                  </button>
                </div>
              )}
              {info && <small role="status">{info}</small>}
              {problem && (
                <p role="alert" className="dangerText">
                  {problem}
                </p>
              )}
            </div>
            <footer>
              <button
                type="button"
                onClick={() => {
                  clear();
                  edit({ ...defaults, installed: draft.installed });
                }}
              >
                <RotateCcw />
                恢复默认
              </button>
              <span className="spacer" />
              <button type="button" className="plain" onClick={close}>
                取消
              </button>
              <button
                type="button"
                className="primary"
                disabled={!!candidate || !!remove}
                onClick={save}
              >
                应用主题
              </button>
            </footer>
          </Modal>,
          document.body,
        )}
    </>
  );
}
