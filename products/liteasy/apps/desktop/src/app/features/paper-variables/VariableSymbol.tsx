import { variableMathParts } from "./variableMath";
import katex from "katex";
import "katex/dist/katex.min.css";

export function VariableSymbol({ value }: { value: string }) {
  const formula = value.trim().replace(/^(?:\$\$(.*?)\$\$|\$(.*?)\$|\\\((.*?)\\\)|\\\[(.*?)\\\])$/s, "$1$2$3$4").trim();
  if (/^[a-zA-Z]{2,}(?:[ -][a-zA-Z]+)*$/.test(formula)) return <span>{formula}</span>;
  return <span className="variable-formula" ref={node => {
    if (!node) return;
    try {
      katex.render(formula, node, { trust: false, maxSize: 5, maxExpand: 200, strict: "ignore" });
    } catch {
      node.textContent = formula;
    }
  }} />;
}

export function VariableExplanation({ value }: { value: string }) {
  return <>{variableMathParts(value).map(({ text, math }, index) =>
    math ? <VariableSymbol key={index} value={text} /> : text
  )}</>;
}
