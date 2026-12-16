import { isMacKeyboard } from "../workbench/workbenchCommands";
import { Menu, MenuTrigger, MenuPopover, MenuList, MenuItem } from "@fluentui/react-components";
import { ArrowClockwiseRegular, ChevronDownRegular } from "@fluentui/react-icons";
import { IconAction } from "../../shared/ui/productPrimitives";

export function PdfRotateControls({ rotate }: { rotate: (delta: number, all?: boolean) => void }) {
  return <div role="group" aria-label="旋转页面" style={{ display: "flex" }}>
    <IconAction density="compact" appearance="subtle" label="当前页向右旋转 90°" title={`当前页向右旋转 90° (${isMacKeyboard() ? "⌘" : "Ctrl"}+Shift+R)`} icon={<ArrowClockwiseRegular />} onClick={() => rotate(90)} />
    <Menu><MenuTrigger disableButtonEnhancement><IconAction density="compact" appearance="subtle" label="更多旋转选项" icon={<ChevronDownRegular />} /></MenuTrigger>
      <MenuPopover><MenuList>
        <MenuItem onClick={() => rotate(-90)}>向左旋转 90°</MenuItem>
        <MenuItem onClick={() => rotate(180)}>旋转 180°</MenuItem>
        <MenuItem onClick={() => rotate(0)}>恢复当前页方向</MenuItem>
        <MenuItem onClick={() => rotate(90, true)}>全部页面向右旋转 90°</MenuItem>
        <MenuItem onClick={() => rotate(-90, true)}>全部页面向左旋转 90°</MenuItem>
        <MenuItem onClick={() => rotate(0, true)}>恢复全部页面方向</MenuItem>
      </MenuList></MenuPopover>
    </Menu>
  </div>;
}
