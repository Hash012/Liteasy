import { type ReactNode } from "react";
import { Accordion, AccordionHeader, AccordionItem, AccordionPanel } from "@fluentui/react-components";

export function AdminDisclosure({ title, children, defaultOpen = false }: {
  title: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
}) {
  return <Accordion collapsible defaultOpenItems={defaultOpen ? ["content"] : []}>
    <AccordionItem value="content">
      <AccordionHeader size="small">{title}</AccordionHeader>
      <AccordionPanel>{children}</AccordionPanel>
    </AccordionItem>
  </Accordion>;
}
