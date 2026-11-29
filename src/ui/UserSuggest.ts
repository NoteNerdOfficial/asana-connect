import { AbstractInputSuggest, App } from "obsidian";
import type { AsanaAPI } from "../api";
import type { AsanaUserCompact } from "../types";

const ME: AsanaUserCompact = { gid: "me", name: "Me" };

/** Type-ahead for Asana users. Calls onPick with the chosen user (gid "me" for yourself). */
export class UserSuggest extends AbstractInputSuggest<AsanaUserCompact> {
  private token = 0;

  constructor(
    app: App,
    private input: HTMLInputElement,
    private api: AsanaAPI,
    private getWorkspace: () => string,
    private onPick: (user: AsanaUserCompact) => void
  ) {
    super(app, input);
  }

  async getSuggestions(query: string): Promise<AsanaUserCompact[]> {
    const q = query.trim();
    if (!q) return [ME];
    const t = ++this.token;
    await new Promise((r) => window.setTimeout(r, 200));
    if (t !== this.token) return [];
    const ws = this.getWorkspace();
    if (!ws) return [ME];
    try {
      const users = await this.api.searchUsers(ws, q);
      return "me".startsWith(q.toLowerCase()) ? [ME, ...users] : users;
    } catch {
      return [ME];
    }
  }

  renderSuggestion(user: AsanaUserCompact, el: HTMLElement): void {
    el.addClass("asana-suggestion");
    el.createDiv({ text: user.name });
    if (user.email) el.createEl("small", { text: user.email });
  }

  selectSuggestion(user: AsanaUserCompact): void {
    this.input.value = user.name;
    this.input.trigger("input");
    this.onPick(user);
    this.close();
  }
}
