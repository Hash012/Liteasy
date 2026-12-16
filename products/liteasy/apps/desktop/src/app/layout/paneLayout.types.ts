export type PaneLayout = {
  bottom: number;
  center: number;
  left: number;
  right: number;
};

export type PaneCollapseState = {
  bottom: boolean;
  left: boolean;
  right: boolean;
};

export const defaultPaneLayout: PaneLayout = {
  bottom: 32,
  center: 50,
  left: 25,
  right: 25
};

export const defaultPaneCollapseState: PaneCollapseState = {
  bottom: true,
  left: true,
  right: true
};
