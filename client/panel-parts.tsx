import { useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import * as ui from "@getpaseo/plugin/client/ui";
import type { PluginWorkspacePanelProps } from "@getpaseo/plugin/client";

// Small building blocks for the Safehouse panel. They take Paseo's theme colors, so the panel follows the host's light and dark themes.
// Stateless parts are plain functions that return host elements; only the parts that keep their own state are components.

export type Colors = PluginWorkspacePanelProps["theme"]["colors"];
export type Tone = "ok" | "warning" | "danger" | "neutral";

export const radius = { card: 12, control: 8, pill: 999 };
export const mono = "monospace";

export function kit(colors: Colors, busy: boolean) {
  const type = {
    title: { color: colors.foreground, fontSize: 22, fontWeight: "600" as const },
    section: { color: colors.foreground, fontSize: 15, fontWeight: "600" as const },
    body: { color: colors.foreground, fontSize: 14 },
    muted: { color: colors.foregroundMuted, fontSize: 13, lineHeight: 18 },
    code: { color: colors.foreground, fontSize: 12.5, fontFamily: mono },
  };
  const toneColor = (tone: Tone) =>
    tone === "ok" ? colors.statusSuccess : tone === "warning" ? colors.statusWarning : tone === "danger" ? colors.statusDanger : colors.foregroundMuted;

  // A state label with a colored dot. Color appears only on the dot, and only for state.
  function chip(label: string, tone: Tone = "neutral") {
    return (
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 3, paddingHorizontal: 9,
        borderRadius: radius.pill, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface2 }}>
        <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: toneColor(tone) }} />
        <Text style={{ color: colors.foreground, fontSize: 12, fontWeight: "500" }}>{label}</Text>
      </View>
    );
  }

  function button(label: string, onPress: () => void, options: { disabled?: boolean; primary?: boolean; small?: boolean; text?: string } = {}) {
    const disabled = busy || !!options.disabled;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={onPress}
        disabled={disabled}
        style={{
          borderWidth: 1,
          borderColor: options.primary ? colors.accent : colors.border,
          backgroundColor: options.primary ? colors.accent : "transparent",
          borderRadius: radius.control,
          paddingVertical: options.small ? 5 : 8,
          paddingHorizontal: options.small ? 10 : 14,
          opacity: disabled ? 0.5 : 1,
          alignSelf: "flex-start",
        }}
      >
        <Text style={{ color: options.primary ? colors.accentForeground : colors.foreground, fontSize: options.small ? 13 : 14, fontWeight: "500" }}>
          {options.text ?? label}
        </Text>
      </Pressable>
    );
  }

  // A switch drawn from the theme. The caller keeps its accessibility role and label.
  function toggle(on: boolean, props: { accessibilityRole: "button" | "checkbox"; accessibilityLabel: string; onPress: () => void; disabled?: boolean; checked?: boolean }) {
    const disabled = busy || !!props.disabled;
    return (
      <Pressable
        accessibilityRole={props.accessibilityRole}
        accessibilityLabel={props.accessibilityLabel}
        {...(props.accessibilityRole === "checkbox" ? { accessibilityState: { checked: props.checked ?? on, disabled } } : {})}
        onPress={props.onPress}
        disabled={disabled}
        hitSlop={8}
        style={{ width: 38, height: 22, borderRadius: 11, padding: 2, justifyContent: "center",
          alignItems: on ? "flex-end" : "flex-start", backgroundColor: on ? colors.accent : colors.surface2,
          borderWidth: 1, borderColor: on ? colors.accent : colors.border, opacity: disabled ? 0.5 : 1 }}
      >
        <View style={{ width: 16, height: 16, borderRadius: 8, backgroundColor: on ? colors.accentForeground : colors.foregroundMuted }} />
      </Pressable>
    );
  }

  // A titled card. The header holds the title and its state or control; the body holds the rest.
  function card(title: string, trailing: ReactNode, children?: ReactNode) {
    return (
      <View style={{ backgroundColor: colors.surface1, borderWidth: 1, borderColor: colors.border, borderRadius: radius.card, padding: 16, gap: 12 }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <Text style={type.section}>{title}</Text>
          {trailing}
        </View>
        {children}
      </View>
    );
  }

  // A setting row: label and one-line state on the left, its control on the right, then any notes below.
  function row(key: string, label: string, state: string, control: ReactNode, notes?: ReactNode, first = false) {
    return (
      <View key={key} style={{ gap: 8, paddingTop: first ? 0 : 12, borderTopWidth: first ? 0 : 1, borderTopColor: colors.border }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <View style={{ flexShrink: 1, gap: 2 }}>
            <Text style={{ ...type.body, fontWeight: "500" }}>{label}</Text>
            <Text style={type.muted}>{state}</Text>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>{control}</View>
        </View>
        {notes}
      </View>
    );
  }

  // The one prominent element: what the user needs to do, with its action in place.
  function callout(tone: Tone, title: string, children: ReactNode) {
    return (
      <View accessibilityRole="alert" style={{ backgroundColor: colors.surface1, borderWidth: 1, borderColor: colors.border,
        borderLeftWidth: 4, borderLeftColor: toneColor(tone), borderRadius: radius.card, padding: 16, gap: 10 }}>
        <Text style={type.section}>{title}</Text>
        {children}
      </View>
    );
  }

  // A command or path in monospace, with a copy button where the client can copy.
  function code(text: string, copyLabel?: string) {
    return (
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: colors.surface0, borderWidth: 1,
        borderColor: colors.border, borderRadius: radius.control, paddingVertical: 6, paddingLeft: 10, paddingRight: 6 }}>
        <Text selectable style={{ ...type.code, flexShrink: 1, flexGrow: 1 }}>{text}</Text>
        {copyLabel ? <CopyButton text={text} label={copyLabel} colors={colors} /> : null}
      </View>
    );
  }

  return { type, chip, button, toggle, card, row, callout, code, toneColor };
}

export function Disclosure({ label, accessibilityLabel, defaultOpen = false, colors, children }:
  { label: string; accessibilityLabel: string; defaultOpen?: boolean; colors: Colors; children: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <View style={{ gap: 8 }}>
      <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)} hitSlop={6} style={{ alignSelf: "flex-start" }}>
        <Text style={{ color: colors.foregroundMuted, fontSize: 13, fontWeight: "500" }}>{open ? "▾" : "▸"} {label}</Text>
      </Pressable>
      {open ? <View style={{ gap: 8, paddingLeft: 14 }}>{children}</View> : null}
    </View>
  );
}

function CopyButton({ text, label, colors }: { text: string; label: string; colors: Colors }) {
  const [copied, setCopied] = useState(false);
  // Older Paseo clients do not offer copyText; the text stays selectable there.
  if (typeof ui.copyText !== "function") return null;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} hitSlop={6}
      onPress={() => void ui.copyText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }, () => {})}
      style={{ borderRadius: 6, paddingVertical: 3, paddingHorizontal: 8, borderWidth: 1, borderColor: colors.border }}>
      <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{copied ? "Copied" : "Copy"}</Text>
    </Pressable>
  );
}
