# Enhanced search

Adds an enhanced search sidebar view and a floating per-conversation session overview to Paseo. A search box sits above the workspace list and searches workspaces, conversation titles, and the messages inside every conversation.

## What it does

- Replaces the sidebar list with a view that keeps the workspace list and adds a search box on top. In project grouping a "聊天" (chat) group with no-project workspaces is always pinned at the top, followed by pinned workspaces and project groups ordered by the selected sort so the most active project comes first; each project group header has a "+" button that opens Paseo's New workspace screen with that project preselected, and the "聊天" group header has a "+" button that opens it with "No project" preselected (falling back to creating the workspace directly when the screen is unavailable). Each group shows up to five workspaces with a "load more" / "collapse" toggle, rows use compact typography, and hovering a row reveals archive and more-actions buttons; while they are visible the title shortens with an ellipsis so the buttons never overlap it. The more-actions menu offers copy path, copy branch name (when the workspace has a branch), rename workspace (inline title editor), mark as read or unread, pin/unpin, labels (toggle existing labels or create a new one), open in file manager (desktop/web), select (multi-select mode with checkboxes, a bottom bar to archive the selected workspaces, and Escape to exit), and archive.
- Adds a display-preferences button (funnel icon) beside the search box with the official sidebar controls: sort (last prompt, created, status, status change), grouping (project, status, none), filters (show background workspaces, include archived, projects, labels) and a clear-filters action. Preferences are saved on this device.
- Searches workspaces through the official workspace query: name, title, branch, project, path, id, and labels.
- Searches conversations through the official agent query: title, workspace, branch, project, provider, and model.
- Extends search to conversation content: user and assistant messages in every conversation are searched with the host's timeline search, and matches are shown as highlighted snippets grouped by conversation.
- Clicking a workspace or conversation opens it in Paseo. Clicking a match opens the conversation and, on desktop/web, scrolls to the matched message and briefly highlights it.
- Adds a workspace header button (dashboard icon, distinct from the native right-sidebar toggle) that toggles an overview column on the right side of the conversation window itself (same tab, no new tab, no split pane, no Explorer sidebar). On desktop/web the conversation window reserves that right-hand space and shifts left so nothing overlaps; the column stays anchored as the window or sidebars resize. It has no outer frame or background and no visible scrollbar — five separate rounded gray collapsible cards sit directly on the chat background, openchamber-style. Clicking the button again hides it and restores the full-width chat. The overview is shown by default, including for newly created tasks, until hidden with the header button:
  - Overview: branch, diff stats, context usage, cache hit rate, tokens, output speed (from the latest completed turn's metrics; providers that report a speed like OMP/Pi/OpenCode use it directly, Claude is computed from output tokens and model time), and cost.
  - Usage: DeepSeek API balance plus any Paseo usage reports. Its refresh button spins while refreshing.
  - Subagents: provider subagents and child Paseo agents, active ones first then inactive by recency, five shown with a "load more" / "collapse" toggle; clicking one opens its session as a tab in the main canvas. Each row has two lines and no status text: the first line shows the task type and title (for example "Explore · 任务1"), and the second line shows the model name and thinking level in small muted text (parsed from the provider subtitle for Claude/OpenCode/OMP subagents, and from the agent's model catalog and thinking option for child Paseo agents). Status is drawn as a green spinner while running, a gray dot when completed, and a red X when failed. While the agent is running it refreshes in the background without clearing the list, so the card no longer flashes.
  - Todo list: the latest task list from the focused conversation, active items first then completed, five shown with a "load more" / "collapse" toggle. It polls in the background while the agent is running and keeps showing the current list during refreshes instead of flashing a loading message.
  - MCP: the MCP servers configured for the focused agent's provider (deduplicated), enabled ones first then disabled, five shown with a "load more" / "collapse" toggle; each has a switch that edits the provider's config file (omp `disabledServers`, opencode `enabled`, Claude `disabledMcpServers`, Codex TOML `enabled`, Paseo `daemon.mcpServer.enabled`) so it can be hot-enabled or disabled; changes refresh automatically when config files change. Its refresh button spins while refreshing.
  - Each of the five cards can be shown or hidden independently under Settings > Plugins > Enhanced search > "概览面板" (all shown by default; saved on this device).
- On desktop/web the plugin re-enables Paseo's animated six-dot running-turn indicator (`turn-working-indicator`) with an injected CSS animation when the operating system requests reduced motion (for example Windows "Animation effects" off), where Paseo would otherwise rest on a static frame.
- The overview column's maximum height aligns with the bottom edge of the composer input. When the content does not fit, a "查看更多" button appears; clicking it expands the column down to the window bottom and shows a down-arrow hint to scroll for more. While the left sidebar is open the overview hides automatically and returns when the sidebar is collapsed again.
- The workspace list mirrors Paseo's sidebar styling: light-gray sidebar surface, compact rows with status dots, and project group headers with icons and spacing.
- The chat outline rail is Paseo's native feature (Settings > Chat outline); the plugin does not duplicate it.

## Setup

After installation the plugin switches the sidebar to its view once. Change it later under Settings > Sidebar > Sidebar view. The plugin also adds an entry row in the sidebar header and a Command Center item that switch back to the view.

DeepSeek balance needs an API key. Enter it under Settings > Plugins > Enhanced search, or set the `DEEPSEEK_API_KEY` environment variable on the daemon host.

Conversation titles are generated by Paseo, not by this plugin. To make them use Chinese, set Paseo's metadata generation instructions for the host (Settings > host > Metadata > Metadata generation > Instructions, for example "Always write titles in Simplified Chinese (简体中文), even when the prompt is in English") or per project in `paseo.json` under `metadataGeneration.title.instructions`.

## Options

- Include archived: off by default. When on, archived conversations and archived workspaces are included in title and content results and are labeled as archived.

## Data and limits

- Uses the Paseo SDK on the selected host: workspace list, agent list, archived workspace list, and each agent's timeline search. The overview cards also read agent usage, session metrics, subagents, provider model catalogs (to label child agents' model and thinking level), and timeline pages, and the label filter reads the host's workspace label catalog.
- The DeepSeek balance check calls `https://api.deepseek.com/user/balance` (or the configured base URL) from the daemon host when a key is configured.
- MCP discovery reads local provider config files (`~/.omp/agent/mcp.json`, `~/.config/opencode/opencode.jsonc`, `~/.claude.json`, `~/.codex/config.toml`, `<PASEO_HOME>/config.json`) and redacts argument values that look like secrets.
- "Open in file manager" uses a plugin RPC on the daemon host: it verifies the directory matches a workspace on that host, then launches the host's file manager (`explorer.exe` on Windows, `open` on macOS, `xdg-open` on Linux) detached. It opens the folder on the machine running the daemon.
- Only user and assistant message text is searched. Reasoning, tool calls, and terminal output are not searched.
- Content search covers conversations on the selected host. Archived conversations are only searched while the Include archived option is on.
- Search results show up to three snippets per conversation; opening a conversation shows the full history.
