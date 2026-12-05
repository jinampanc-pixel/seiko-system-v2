"use client";

import { Children, isValidElement, useState, type HTMLAttributes, type ReactNode } from "react";

function messageText(children: ReactNode): string {
  return Children.toArray(children).map(child => isValidElement<{ children?: ReactNode }>(child)
    ? messageText(child.props.children) : String(child ?? "")).join(" ");
}

/** Dismisses presentation only; never clears an error, pending save or recovery state. */
export function DismissibleMessage({ children, className = "", role = "alert", ...props }: HTMLAttributes<HTMLDivElement>) {
  const signature = messageText(children);
  const [dismissed, setDismissed] = useState<string | null>(null);
  if (dismissed === signature) return null;
  return <div {...props} role={role} className={`dismissibleMessage ${className}`}>
    <div className="dismissibleMessageContent">{children}</div>
    <button type="button" className="dismissMessageButton" aria-label="Dismiss Message" onClick={() => setDismissed(signature)}>×</button>
  </div>;
}
