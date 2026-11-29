import { debounce, MarkdownRenderChild } from "obsidian";
import type AsanaPlugin from "../main";
import { renderError, renderSetupCard, renderSkeleton, renderWarnings } from "../ui/components";

/**
 * Base for code-block renderers: shows a skeleton the first time, keeps the old
 * content visible (dimmed) while refreshing, and re-renders when any task changes.
 */
export abstract class AsanaBlock extends MarkdownRenderChild {
  private hasRendered = false;
  private renderToken = 0;

  constructor(containerEl: HTMLElement, protected plugin: AsanaPlugin) {
    super(containerEl);
  }

  onload() {
    void this.refresh();
    const later = debounce(() => void this.refresh(), 800, true);
    this.registerEvent(this.plugin.events.on("tasks-changed", later));
    this.registerEvent(this.plugin.events.on("settings-changed", later));
  }

  /** Loads data and returns a function that draws it into a fresh container. */
  protected abstract fetchData(): Promise<(el: HTMLElement) => void>;

  /** Problems with the block's own source, shown even when loading fails. */
  protected warnings(): string[] {
    return [];
  }

  /** Whether this block can only work with a default workspace configured. */
  protected needsWorkspace(): boolean {
    return false;
  }

  protected skeletonRows(): number {
    return 3;
  }

  async refresh(): Promise<void> {
    const token = ++this.renderToken;
    const el = this.containerEl;
    const { api, settings } = this.plugin;
    const needsToken = !api.hasToken;
    if (needsToken || (this.needsWorkspace() && !settings.defaultWorkspaceGid)) {
      this.hasRendered = false;
      el.empty();
      renderWarnings(el, this.warnings());
      renderSetupCard(el, this.plugin, needsToken);
      return;
    }
    if (!this.hasRendered) {
      el.empty();
      renderSkeleton(el, this.skeletonRows());
    } else {
      el.addClass("asana-is-refreshing");
    }
    try {
      const draw = await this.fetchData();
      if (token !== this.renderToken) return;
      el.empty();
      draw(el);
      this.hasRendered = true;
    } catch (e) {
      if (token !== this.renderToken) return;
      el.empty();
      renderWarnings(el, this.warnings());
      renderError(el, e, () => void this.refresh());
    } finally {
      if (token === this.renderToken) el.removeClass("asana-is-refreshing");
    }
  }
}
