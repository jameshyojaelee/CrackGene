import type { ComponentProps } from "react";
import { OFFLINE_MESSAGE, useStrictOffline } from "../../lib/offline";

// Omit href entirely to cover keyboard activation, middle-click and the context menu.
export function ExternalLinkAnchor(props: ComponentProps<"a">) {
  if (useStrictOffline()) return <span title={OFFLINE_MESSAGE}>{props.children}</span>;
  return <a {...props} />;
}
