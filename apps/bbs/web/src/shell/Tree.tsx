import { cn } from "@herkules/ui/lib/utils";
import { ChevronRight } from "lucide-react";
import { useState, type ReactNode } from "react";

export interface TreeNode<T> {
  readonly key: string;
  readonly label: string;
  readonly count?: number;
  readonly value: T;
  readonly children: readonly TreeNode<T>[];
}

interface TreeProps<T> {
  nodes: readonly TreeNode<T>[];
  /** The key of the node the page shows. */
  selected: string | undefined;
  /** The row's link; the caller knows the route. */
  link: (
    node: TreeNode<T>,
    props: { className: string; "aria-current": "true" | undefined; children: ReactNode },
  ) => ReactNode;
}

const holds = (node: TreeNode<unknown>, key: string): boolean =>
  node.key === key || node.children.some((child) => holds(child, key));

/** Selecting a row opens it; the chevron opens or closes it without leaving the page. */
export function Tree<T>({ nodes, selected, link }: TreeProps<T>) {
  const [toggled, setToggled] = useState<ReadonlyMap<string, boolean>>(new Map());

  const draw = (list: readonly TreeNode<T>[], nested: boolean): ReactNode => (
    <ul className={cn("m-0 list-none p-0", nested && "ml-[13px] border-l border-line pl-1")}>
      {list.map((node) => {
        const on = node.key === selected;
        const branch = node.children.length > 0;
        const open =
          branch && (toggled.get(node.key) ?? (selected !== undefined && holds(node, selected)));
        return (
          <li key={node.key}>
            <div
              className={cn(
                "flex items-center rounded-md hover:bg-surface-2",
                on && "bg-surface-2 font-medium",
              )}
            >
              {branch ? (
                <button
                  type="button"
                  className="grid size-7 flex-none cursor-pointer place-items-center text-muted-foreground hover:text-ink"
                  aria-expanded={open}
                  aria-label={`展开${node.label}`}
                  onClick={() => setToggled(new Map(toggled).set(node.key, !open))}
                >
                  <ChevronRight
                    className={cn("size-3.5 transition-transform", open && "rotate-90")}
                  />
                </button>
              ) : (
                <span className="w-2 flex-none" />
              )}
              {link(node, {
                className: cn(
                  "flex min-w-0 flex-1 items-baseline gap-2 py-1 pr-2 text-[13px]",
                  on ? "text-ink" : "text-ink-2",
                ),
                "aria-current": on ? "true" : undefined,
                children: (
                  <>
                    <span className="min-w-0 flex-1 truncate" title={node.label}>
                      {node.label}
                    </span>
                    {node.count !== undefined && (
                      <span className="text-xs font-normal text-muted-foreground">
                        {node.count}
                      </span>
                    )}
                  </>
                ),
              })}
            </div>
            {open && draw(node.children, true)}
          </li>
        );
      })}
    </ul>
  );
  return draw(nodes, false);
}
