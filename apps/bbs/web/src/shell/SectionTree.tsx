/** The sidebar's lower half: a tree of whatever section the reader is in. */
import { useQuery } from "@tanstack/react-query";
import { Link, useParams, useRouteContext, useSearch } from "@tanstack/react-router";
import { useMemo, useState } from "react";

import {
  LENSES as ARTICLE_LENSES,
  articleTree,
  articlesOf,
  filterKey,
  type Lens as ArticleLens,
} from "../articles/model.ts";
import { chinese } from "../lib/title.ts";
import type { ResourceNode } from "../../../src/library/resources.ts";
import { LENSES as RULE_LENSES, lensOf, ruleBook, ruleTree } from "../rules/model.ts";
import { Disclosure } from "./Disclosure.tsx";
import { Segmented, SEGMENT } from "./Segmented.tsx";
import { Tree, type TreeNode } from "./Tree.tsx";

/** Otherwise the router marks every ancestor as the current page too. */
const EXACT = { exact: true };

function Lenses<L extends string>({
  lenses,
  value,
  onChange,
}: {
  lenses: readonly L[];
  value: L;
  onChange: (lens: L) => void;
}) {
  return (
    <Segmented label="分类方式" className="mb-2">
      {lenses.map((lens) => (
        <button
          key={lens}
          type="button"
          className={SEGMENT}
          aria-pressed={lens === value}
          data-on={lens === value || undefined}
          onClick={() => onChange(lens)}
        >
          {lens}
        </button>
      ))}
    </Segmented>
  );
}

export function SectionTree({ path }: { path: string }) {
  if (path.startsWith("/wiki")) return <DocumentTree />;
  if (path.startsWith("/rules")) return <RulesTree />;
  if (path.startsWith("/article/") && path !== "/article/") {
    return (
      <Disclosure title="文章分类">
        <ArticleTree />
      </Disclosure>
    );
  }
  if (path === "/" || path === "/search" || path === "/article" || path === "/article/") {
    return <ArticleTree />;
  }
  return null;
}

function ArticleTree() {
  const { q } = useRouteContext({ from: "__root__" });
  const { data } = useQuery(q.articleIndex());
  const filter = useSearch({ from: "/article", shouldThrow: false });
  const [lens, setLens] = useState<ArticleLens>(filter?.school ? "学校" : "方向");
  const nodes = useMemo(() => data && articleTree(articlesOf(data), lens), [data, lens]);
  if (!nodes) return null;
  return (
    <>
      <Lenses lenses={ARTICLE_LENSES} value={lens} onChange={setLens} />
      <Tree
        key={lens}
        nodes={nodes}
        selected={filter && filterKey(filter)}
        link={(node, props) => (
          <Link to="/article" search={node.value} activeOptions={EXACT} {...props} />
        )}
      />
    </>
  );
}

function RulesTree() {
  const { q } = useRouteContext({ from: "__root__" });
  const search = useSearch({ from: "/rules", shouldThrow: false });
  const params = useParams({ from: "/rules/$season/$number", shouldThrow: false });
  const { data: overview } = useQuery(q.ruleOverview());
  const season = params?.season ?? search?.season ?? overview?.seasons[0]?.season;
  const { data: rows } = useQuery({ ...q.ruleSeason(season ?? 0), enabled: season !== undefined });
  const [lens, setLens] = useState(() => lensOf(search?.at));
  const nodes = useMemo(() => rows && ruleTree(ruleBook(rows), lens), [rows, lens]);
  if (!nodes) return null;
  return (
    <>
      <Lenses lenses={RULE_LENSES} value={lens} onChange={setLens} />
      <Tree
        key={lens}
        nodes={nodes}
        selected={search?.at}
        link={(node, props) => (
          <Link
            to="/rules"
            search={{
              at: node.key,
              season: season === overview?.seasons[0]?.season ? undefined : season,
            }}
            activeOptions={EXACT}
            {...props}
          />
        )}
      />
    </>
  );
}

const documentNodes = (nodes: readonly ResourceNode[]): TreeNode<null>[] =>
  nodes.map((node) => ({
    key: node.id,
    label: chinese(node.title),
    value: null,
    children: documentNodes(node.children),
  }));

function DocumentTree() {
  const { q } = useRouteContext({ from: "__root__" });
  const { data } = useQuery(q.resourceCatalog());
  const params = useParams({ from: "/wiki/20204847/$id", shouldThrow: false });
  const nodes = useMemo(() => data && documentNodes(data.tree), [data]);
  if (!nodes) return null;
  return (
    <Tree
      nodes={nodes}
      selected={params?.id}
      link={(node, props) => (
        <Link to="/wiki/20204847/$id" params={{ id: node.key }} activeOptions={EXACT} {...props} />
      )}
    />
  );
}
