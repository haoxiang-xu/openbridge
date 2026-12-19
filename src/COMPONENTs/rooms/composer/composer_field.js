import { memo, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { ConfigContext } from "../../../CONTAINERs/config/context";
import { FloatingTextField } from "../../../BUILTIN_COMPONENTs/input/textfield";
import CommandPalettePanel from "./command_palette_panel";
import InputActionButtons from "./input_action_buttons";
import EmojiPickerPanel, { EmojiPickerToggle } from "../../emoji/emoji_picker";
import { renderFluentEmoji } from "../../emoji/fluent_emoji";
import { useTranslation } from "../../../BUILTIN_COMPONENTs/mini_react/use_translation";
import { captureSendOrigin } from "../send_morph/send_morph_origin";

/**
 * Detect an in-progress "@" mention at the caret: an "@" at the start or after
 * whitespace, then up to 40 characters with no newline or second "@". Spaces
 * are allowed, since a member's name can have them; the menu closes by itself
 * once nothing matches. Returns { start, query } (query includes the "@").
 */
export const detectMentionTrigger = (text, caret) => {
  if (typeof text !== "string") return null;
  const at = Number.isFinite(caret) ? caret : text.length;
  const before = text.slice(0, at);
  const idx = before.lastIndexOf("@");
  if (idx === -1) return null;
  if (idx > 0 && !/\s/.test(before[idx - 1])) return null;
  const between = before.slice(idx + 1);
  if (/[\n@]/.test(between) || between.length > 40) return null;
  return { start: idx, query: before.slice(idx) };
};

/* How long the emptied composer hides its placeholder once the draft has
   left (the morph clears the composer's text row in about this time), and a
   ceiling in case the send never clears the composer at all. */
const PLACEHOLDER_HUSH_MS = 200;
const PLACEHOLDER_HUSH_MAX_MS = 1500;

/**
 * The room composer: a one-line pill that grows with what is typed, with
 * "@" member mentions, a Fluent emoji picker and the send morph. Plain text
 * only: no attachments, models, tools or "/" commands.
 *
 * mentionItems: rows of { name: "@Name", description, renderIcon?,
 * sourceLabel? }. A pick writes `${name} ` in place of the typed "@query".
 */
const ComposerField = ({
  value,
  onChange,
  onSend,
  sendDisabled = false,
  placeholder,
  disclaimer,
  mentionItems = null,
}) => {
  const { t } = useTranslation();
  const { theme, onThemeMode } = useContext(ConfigContext);
  const isDark = onThemeMode === "dark_mode";
  const inputRef = useRef(null);
  const color = theme?.color || "#222";

  /* Send morph: record where the composer is right before the draft goes to
     onSend, so the message list can morph it into the new bubble. */
  const [placeholderHushed, setPlaceholderHushed] = useState(false);
  const hushTimerRef = useRef(null);
  /* Stops a running voice recording; set by the mic button. */
  const voiceControlRef = useRef(null);
  const sendWithMorphOrigin = useCallback(() => {
    if (!onSend) return;
    // Sending while the mic is on ends the recording: the dictated text
    // already in the composer goes out with this message.
    voiceControlRef.current?.();
    const origin = captureSendOrigin({ textarea: inputRef.current, text: value });
    if (origin) {
      clearTimeout(hushTimerRef.current);
      setPlaceholderHushed(true);
      hushTimerRef.current = setTimeout(
        () => setPlaceholderHushed(false),
        PLACEHOLDER_HUSH_MAX_MS,
      );
    }
    onSend();
  }, [onSend, value]);
  useEffect(() => {
    if (!placeholderHushed || value) return undefined;
    const timer = setTimeout(() => setPlaceholderHushed(false), PLACEHOLDER_HUSH_MS);
    return () => clearTimeout(timer);
  }, [placeholderHushed, value]);
  useEffect(() => () => clearTimeout(hushTimerRef.current), []);
  const [focused, setFocused] = useState(false);

  /* ── "@" mention menu ── */
  const [trigger, setTrigger] = useState(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const [visibleIds, setVisibleIds] = useState([]);
  const prevValueRef = useRef(value);
  const pendingCaretRef = useRef(null);

  const handleValueChange = useCallback(
    (nextValue, event) => {
      if (!onChange) return;
      const caret =
        event?.target && Number.isFinite(event.target.selectionStart)
          ? event.target.selectionStart
          : nextValue.length;
      setTrigger(mentionItems ? detectMentionTrigger(nextValue, caret) : null);
      onChange(nextValue);
    },
    [onChange, mentionItems],
  );

  // restore the caret after a pick rewrote the value
  useEffect(() => {
    if (pendingCaretRef.current == null) return;
    const caret = pendingCaretRef.current;
    pendingCaretRef.current = null;
    const el = inputRef.current;
    if (el) {
      el.focus();
      try {
        el.setSelectionRange(caret, caret);
      } catch {
        /* detached or non-text state — ignore */
      }
    }
  }, [value]);

  const renderOverlay = useCallback((text) => renderFluentEmoji(text), []);

  const [emojiOpen, setEmojiOpen] = useState(false);
  /* Mounted from opening until the panel's exit animation ends. */
  const [emojiMounted, setEmojiMounted] = useState(false);
  const closeEmoji = useCallback(() => setEmojiOpen(false), []);
  const emojiExited = useCallback(() => setEmojiMounted(false), []);
  const toggleEmoji = useCallback(() => {
    setEmojiOpen((was) => {
      if (!was) setEmojiMounted(true);
      return !was;
    });
  }, []);
  /* Insert at the caret (the field keeps its selection while the picker
     has focus), then hand the caret back just after the emoji. */
  const insertEmoji = useCallback(
    (glyph) => {
      if (!onChange) return;
      const el = inputRef.current;
      const current = value || "";
      const start = Number.isFinite(el?.selectionStart) ? el.selectionStart : current.length;
      const end = Number.isFinite(el?.selectionEnd) ? el.selectionEnd : start;
      pendingCaretRef.current = start + glyph.length;
      onChange(current.slice(0, start) + glyph + current.slice(end));
    },
    [onChange, value],
  );

  /* Dictated text is written live into the composer while the user speaks:
     it fills the span between what was before and after the caret when
     recording started, and later results may rewrite that span. A space is
     added only where two Latin words would otherwise run together. If the
     composer changes under dictation (typed, sent, cleared), that text is
     kept and only words that arrive afterwards are appended to it. */
  const valueRef = useRef(value);
  valueRef.current = value;
  const voiceLiveRef = useRef(null);
  /* The composer value at the moment the user last typed, clicked or moved
     the caret in the textarea. */
  const userCaretRef = useRef(null);
  const noteUserCaret = (event) => {
    if (event.target === inputRef.current) userCaretRef.current = event.target.value;
  };
  const voiceHandlers = useMemo(() => {
    if (!onChange) return undefined;
    const write = (text) => {
      const live = voiceLiveRef.current;
      if (!live) return null;
      const current = valueRef.current || "";
      if (current !== live.written) {
        live.before = current;
        live.after = "";
        live.skip = live.text;
      }
      live.text = text;
      let shared = 0;
      while (
        shared < text.length &&
        shared < live.skip.length &&
        text[shared] === live.skip[shared]
      ) {
        shared += 1;
      }
      const tail = live.skip ? text.slice(shared).trimStart() : text;
      const gap =
        /[A-Za-z0-9.,!?]$/.test(live.before) && /^[A-Za-z0-9]/.test(tail) ? " " : "";
      const next = `${live.before}${gap}${tail}${live.after}`;
      live.written = next;
      valueRef.current = next;
      if (next !== current) onChange(next);
      return live.before.length + gap.length + tail.length;
    };
    return {
      controlRef: voiceControlRef,
      onStart: () => {
        const current = valueRef.current || "";
        // The caret counts only if the user placed it in the text as it is
        // now; a restored draft or a value set by the app gets dictation at
        // the end. The textarea keeps its caret after the mic takes focus.
        const caret = inputRef.current?.selectionStart;
        const at =
          userCaretRef.current === current &&
          Number.isInteger(caret) &&
          caret <= current.length
            ? caret
            : current.length;
        voiceLiveRef.current = {
          before: current.slice(0, at),
          after: current.slice(at),
          written: current,
          text: "",
          skip: "",
        };
      },
      onUpdate: (text) => {
        write(text || "");
      },
      onFinal: (text) => {
        const caret = write(text || "");
        voiceLiveRef.current = null;
        if (caret === null) return;
        requestAnimationFrame(() => {
          const node = inputRef.current;
          if (!node?.focus) return;
          node.focus();
          node.setSelectionRange?.(caret, caret);
        });
      },
    };
  }, [onChange]);

  const query = trigger ? trigger.query.slice(1).toLowerCase() : "";
  const items = useMemo(
    () =>
      trigger
        ? (mentionItems || []).filter((item) =>
            String(item.name).slice(1).toLowerCase().includes(query),
          )
        : [],
    [trigger, mentionItems, query],
  );
  const menuOpen = !dismissed && !!trigger && items.length > 0;
  const rowIds = visibleIds.length > 0 ? visibleIds : items.map((item) => item.name);

  // any edit re-arms the menu and resets the highlighted row
  useEffect(() => {
    if (prevValueRef.current !== value) {
      prevValueRef.current = value;
      setDismissed(false);
      setActiveIndex(0);
    }
  }, [value]);

  // drop a stale trigger once the typed token is gone (e.g. cleared on send)
  useEffect(() => {
    if (!trigger) return;
    const tokenInText = value.slice(trigger.start, trigger.start + trigger.query.length);
    if (tokenInText !== trigger.query) setTrigger(null);
  }, [value, trigger]);

  const handlePick = useCallback(
    (item) => {
      if (!item) return;
      if (onChange && trigger) {
        const inserted = `${item.name} `;
        const nextValue =
          value.slice(0, trigger.start) +
          inserted +
          value.slice(trigger.start + trigger.query.length);
        pendingCaretRef.current = trigger.start + inserted.length;
        onChange(nextValue);
      }
      setTrigger(null);
      setDismissed(true);
      setActiveIndex(0);
    },
    [onChange, trigger, value],
  );

  const handleKeyDown = useCallback(
    (e) => {
      if (menuOpen) {
        const rowCount = rowIds.length;
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setActiveIndex((i) => (i + 1) % rowCount);
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          setActiveIndex((i) => (i - 1 + rowCount) % rowCount);
          return;
        }
        if (e.key === "Enter" || e.key === "Tab") {
          if (e.nativeEvent?.isComposing || e.isComposing) return;
          e.preventDefault();
          const id = rowIds[activeIndex < rowCount ? activeIndex : 0];
          handlePick(items.find((candidate) => candidate.name === id));
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          setDismissed(true);
          return;
        }
      }
      if (e.key === "Enter" && !e.shiftKey) {
        if (e.nativeEvent?.isComposing || e.isComposing) return;
        e.preventDefault();
        if (!sendDisabled && onSend) sendWithMorphOrigin();
      }
    },
    [menuOpen, rowIds, activeIndex, items, handlePick, sendDisabled, onSend, sendWithMorphOrigin],
  );

  /* One line is a pill: half the resting height, from the same textfield
     tokens FloatingTextField sizes itself with. */
  const tf = theme?.textfield || {};
  const composerRadius =
    (Math.round((tf.fontSize || 16) * (tf.lineHeight || 1.5)) + 2 * (tf.padding ?? 12)) / 2;

  return (
    <div
      onKeyUpCapture={noteUserCaret}
      onMouseUpCapture={noteUserCaret}
      style={{
        flexShrink: 0,
        padding: "0px 20px 16px",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
      }}
    >
      <div style={{ width: "100%", maxWidth: 780, padding: "0 20px", boxSizing: "border-box" }}>
        <div style={{ position: "relative" }}>
          {(emojiOpen || emojiMounted) && (
            <EmojiPickerPanel
              open={emojiOpen}
              onPick={insertEmoji}
              onClose={closeEmoji}
              onExited={emojiExited}
            />
          )}
          <FloatingTextField
            textarea_ref={inputRef}
            aria_label={placeholder}
            value={value}
            min_rows={1}
            max_display_rows={6}
            set_value={handleValueChange}
            placeholder={placeholderHushed ? "" : placeholder}
            overlay_render={renderOverlay}
            on_focus={() => setFocused(true)}
            on_blur={() => {
              setFocused(false);
              setTrigger(null);
            }}
            on_key_down={handleKeyDown}
            content_section={
              menuOpen ? (
                <CommandPalettePanel
                  open={menuOpen}
                  query={trigger?.query || "@"}
                  items={items}
                  activeIndex={activeIndex}
                  onPick={handlePick}
                  onHoverId={(nodeId) => setActiveIndex(Math.max(0, rowIds.indexOf(nodeId)))}
                  onVisibleChange={setVisibleIds}
                  hintLabel="MEMBERS"
                  onOrganize={null}
                  visibleRowCount={visibleIds.length}
                  isDark={isDark}
                />
              ) : null
            }
            force_content_active={value.length > 0 || focused}
            functional_section={
              /* The pill's end is a half circle; the send circle sits on its
                 centre. InputActionButtons pulls itself out by 6px on every
                 side (margin -6); the 6px padding gives the field the
                 button's true size back. */
              <div style={{ display: "flex", alignItems: "center" }}>
                <EmojiPickerToggle
                  open={emojiOpen}
                  onToggle={toggleEmoji}
                  label={t("emoji.button")}
                  color={color}
                  style={{ marginRight: 12 }}
                />
                <div style={{ padding: 6 }}>
                  <InputActionButtons
                    value={value}
                    color={color}
                    isDark={isDark}
                    isStreaming={false}
                    sendDisabled={sendDisabled}
                    onClear={() => onChange && onChange("")}
                    onSend={sendWithMorphOrigin}
                    voiceHandlers={voiceHandlers}
                  />
                </div>
              </div>
            }
            style={{
              width: "100%",
              margin: 0,
              borderRadius: composerRadius,
              boxShadow: isDark
                ? "0 8px 32px rgba(0,0,0,0.35), 0 2px 8px rgba(0,0,0,0.18)"
                : "0 8px 32px rgba(0,0,0,0.06), 0 2px 8px rgba(0,0,0,0.04)",
              boxShadowFocus: isDark
                ? "0 14px 44px rgba(0,0,0,0.4), 0 4px 12px rgba(0,0,0,0.2)"
                : "0 14px 44px rgba(0,0,0,0.08), 0 4px 10px rgba(0,0,0,0.05)",
              position: "relative",
              zIndex: 2,
              backgroundColor: isDark
                ? "color-mix(in srgb, var(--ob-surface, rgb(30, 30, 30)) 60%, transparent)"
                : "color-mix(in srgb, var(--ob-surface, rgb(255, 255, 255)) 72%, transparent)",
              backdropFilter: "blur(20px) saturate(130%)",
            }}
          />
        </div>

        {/* The disclaimer's line is always kept, so the composer sits at the
            same height whether or not there is an error to show. */}
        <div
          style={{
            textAlign: "center",
            fontSize: 11,
            fontFamily: theme?.font?.fontFamily || "inherit",
            color,
            opacity: isDark ? 0.3 : 0.4,
            paddingTop: 8,
            userSelect: "none",
            WebkitUserSelect: "none",
          }}
        >
          {disclaimer || " "}
        </div>
      </div>
    </div>
  );
};

export default memo(ComposerField);
