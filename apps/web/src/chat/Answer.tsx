// An answer's text. It comes from outside: nothing in it loads or runs anything, and only web and mail links leave.
import { TextLink } from "@rudehn/ui";
import { createContext, useContext, useMemo } from "react";
import type { ComponentProps, ReactNode } from "react";
import Markdown from "react-markdown";
import type { Components, ExtraProps } from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Kind, Resolve } from "./resolve.ts";

export interface Links {
  resolve: Resolve;
  onGo: (kind: Kind, id: string) => void;
}

const INSIDE = /^(node|connection):(.*)$/i;
const OUTSIDE = /^(https?:\/\/|mailto:)/i;

export const GoLink = ({ children, onClick }: { children: ReactNode; onClick: () => void }) => (
  <TextLink render={<button type="button" />} onClick={onClick} className="cursor-pointer text-left wrap-anywhere">
    {children}
  </TextLink>
);

type Hast = NonNullable<ExtraProps["node"]>;
const textOf = (node: Hast["children"][number] | Hast): string =>
  node.type === "text" ? node.value : "children" in node ? node.children.map(textOf).join("") : "";

// Through a context, so that a link stays the same element, with the keyboard if it has it, while what it leads to
// changes.
const LinksContext = createContext<Links>({ resolve: () => null, onGo: () => {} });

function A({ href = "", children, node }: ComponentProps<"a"> & ExtraProps) {
  const { resolve, onGo } = useContext(LinksContext);
  const inside = INSIDE.exec(href);
  if (inside) {
    const kind = inside[1]!.toLowerCase() as Kind;
    const id = resolve(kind, inside[2]!);
    return id === null ? <>{children}</> : <GoLink onClick={() => onGo(kind, id)}>{children}</GoLink>;
  }
  if (!OUTSIDE.test(href)) return <>{children}</>;
  const words = node ? textOf(node) : "";
  return (
    <TextLink href={href} target="_blank" rel="noopener noreferrer" className="wrap-anywhere">
      {/* Each on its own, so that no mark in the words, or before the link, can turn the address round. */}
      <bdi>{children}</bdi>
      {words !== href && `mailto:${words}` !== href && (
        <>
          {" ("}
          <bdi dir="ltr">{href}</bdi>)
        </>
      )}
    </TextLink>
  );
}

// No heading is larger than the panel's own, and none is part of the page's outline.
const Heading = ({ children }: ExtraProps & { children?: ReactNode }) => <p className="font-semibold">{children}</p>;

const COMPONENTS: Components = {
  a: A,
  h1: Heading,
  h2: Heading,
  h3: Heading,
  h4: Heading,
  h5: Heading,
  h6: Heading,
  // An image would tell whoever serves it that it was seen, and what its address carries.
  img: ({ alt }) => <>{alt}</>,
  // The box of a task list, which the words beside it do not name.
  input: ({ checked }) => (
    <input type="checkbox" checked={checked ?? false} disabled readOnly aria-label={checked ? "Done" : "Not done"} />
  ),
  // What is wider than the panel scrolls, also by the keyboard.
  pre: ({ children }) => <pre tabIndex={0}>{children}</pre>,
  table: ({ children }) => (
    <div tabIndex={0} className="chat-table">
      <table>{children}</table>
    </div>
  ),
};

const allowed = (url: string) => (INSIDE.test(url) || OUTSIDE.test(url) ? url : "");

export function Answer({ text, resolve, onGo }: Links & { text: string }) {
  const links = useMemo(() => ({ resolve, onGo }), [resolve, onGo]);
  return (
    <LinksContext value={links}>
      <div className="chat-answer">
        <Markdown remarkPlugins={[remarkGfm]} urlTransform={allowed} components={COMPONENTS}>
          {text}
        </Markdown>
      </div>
    </LinksContext>
  );
}
