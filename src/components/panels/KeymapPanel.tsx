import type { ConnectResult } from "../../api/device";
import BindingEditor from "./BindingEditor";
import LayerEditor from "./LayerEditor";
import PositionMap from "./PositionMap";

/** The declared write granularity determines how to keep edits and local layers in sync. */
export default function KeymapPanel({ session }: { session: ConnectResult }) {
  const { strategy } = session.profile.capabilities.keymap;
  switch (strategy) {
    case "positions":
      return <PositionMap session={session} />;
    case "wholeLayer":
      return <LayerEditor session={session} />;
    case "pagedLayer":
    case "singleEntry":
      return <BindingEditor session={session} />;
  }
}
