import { useLayoutEffect, useRef, useState } from "react";
import { CheckmarkRegular, CopyRegular } from "@fluentui/react-icons";
import { ActionButton, IconAction, InlineNotice, StateIcon } from "./productPrimitives";
import { VisuallyHidden } from "./VisuallyHidden";

type CopyActionProps = {
  label: string;
  text: string;
  /** Prepare source snapshots only on activation, never on every streamed update. */
  format?: () => string;
  iconOnly?: boolean;
  className?: string;
};

export function CopyAction({ text, label, iconOnly, format, className }: CopyActionProps) {
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");
  const request = useRef(0);
  const reset = useRef<number>();
  useLayoutEffect(() => {
    setStatus("idle");
    return () => {
      request.current++;
      window.clearTimeout(reset.current);
    };
  }, [text]);

  async function copy() {
    const current = ++request.current;
    window.clearTimeout(reset.current);
    setStatus("idle");
    try {
      await navigator.clipboard.writeText(format ? format() : text);
      if (current !== request.current) return;
      setStatus("copied");
      reset.current = window.setTimeout(() => setStatus("idle"), 1200);
    } catch {
      if (current === request.current) setStatus("failed");
    }
  }

  const copied = status === "copied";
  const icon = <StateIcon active={copied} rest={<CopyRegular />} selected={<CheckmarkRegular />} />;
  return <>
    {iconOnly ? <>
      <IconAction label={label} description={copied ? "已复制" : label} density="compact" appearance="subtle"
        className={className} icon={icon} onClick={copy} />
      <VisuallyHidden aria-live="polite">{copied ? "已复制" : ""}</VisuallyHidden>
    </> : <ActionButton onClick={copy} icon={icon} className={className}>
      <span className="product-copy-label" aria-live="polite">{copied ? "已复制" : label}</span>
    </ActionButton>}
    {status === "failed" && <InlineNotice intent="error" message="复制失败，请选中正文复制。" />}
  </>;
}
