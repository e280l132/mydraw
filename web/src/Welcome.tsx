// Welcome screen on an empty drawing (Excalidraw's WelcomeScreen, gone after the first shape):
// ways to start, from the command registry, and hints at the toolbar and menu.
import { WelcomeScreen } from "@excalidraw/excalidraw";
import { command } from "../../shared/commands";
import { sc } from "../../shared/shortcuts";
import type { MenuCommand } from "../../shared/types";

const START = ["insert.template", "file.importText", "claude.ask", "file.open", "help.sample", "help.center", "claude.setup"] as const;
const LABEL: Partial<Record<(typeof START)[number], string>> = {
  "insert.template": "Start from a template…",
  "claude.ask": "Ask Claude to draw it…",
  "help.sample": "Open the sample drawing",
  "claude.setup": "Connect Claude Code and the mydraw command…",
};

export function Welcome({ onCommand }: { onCommand(cmd: MenuCommand): void }) {
  return (
    <WelcomeScreen>
      <WelcomeScreen.Hints.ToolbarHint>Shapes, arrows, tables and zones</WelcomeScreen.Hints.ToolbarHint>
      <WelcomeScreen.Hints.MenuHint>Every command, settings and help</WelcomeScreen.Hints.MenuHint>
      <WelcomeScreen.Center>
        <WelcomeScreen.Center.Heading>
          <span className="md-welcome-title">Draw a diagram, or start from one</span>
          <span className="md-welcome-sub">
            {sc("paletteAlways")} finds any command · right-click for what fits · {sc("help")} for help
          </span>
        </WelcomeScreen.Center.Heading>
        <WelcomeScreen.Center.Menu>
          {START.map((id) => {
            const c = command(id);
            return (
              <WelcomeScreen.Center.MenuItem key={id} className={`md-welcome-item`} data-cmd={id} title={c.description} shortcut={c.shortcut ? sc(c.shortcut) : null} onSelect={() => onCommand(c.command)}>
                {LABEL[id] ?? c.title}
              </WelcomeScreen.Center.MenuItem>
            );
          })}
        </WelcomeScreen.Center.Menu>
      </WelcomeScreen.Center>
    </WelcomeScreen>
  );
}
