/**
 * Tracks everything one import created so a cancelled or failed import can
 * remove exactly its own output and nothing else.
 */
export class Tracker {
  private roots: SceneNode[] = [];
  private styles: BaseStyle[] = [];
  private variables: Variable[] = [];
  private collections: VariableCollection[] = [];
  private committed = false;

  root(node: SceneNode) {
    this.roots.push(node);
  }
  style(style: BaseStyle) {
    this.styles.push(style);
  }
  variable(variable: Variable) {
    this.variables.push(variable);
  }
  collection(collection: VariableCollection) {
    this.collections.push(collection);
  }

  commit() {
    this.committed = true;
  }

  /** Removes created output. Returns the number of removed top-level items. */
  rollback() {
    if (this.committed) return 0;
    let removed = 0;
    const attempt = (remove: () => void) => {
      try {
        remove();
        removed++;
      } catch {
        /* Already removed, for example by the user. */
      }
    };
    for (const node of this.roots)
      if (!node.removed) attempt(() => node.remove());
    for (const style of this.styles) attempt(() => style.remove());
    for (const variable of this.variables) attempt(() => variable.remove());
    for (const collection of this.collections)
      attempt(() => collection.remove());
    this.roots = [];
    this.styles = [];
    this.variables = [];
    this.collections = [];
    return removed;
  }

  get touched() {
    return (
      this.roots.length +
      this.styles.length +
      this.variables.length +
      this.collections.length
    );
  }
}
