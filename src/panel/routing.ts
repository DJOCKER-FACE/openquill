export function createPanelRouting<Frame>() {
  const owners = new Map<number, Frame>();
  return {
    owner: (tab: number) => owners.get(tab),
    focus(tab: number, frame: Frame, editable: boolean) {
      if (editable) owners.set(tab, frame);
      else if (owners.get(tab) === frame) owners.delete(tab);
    },
    drop(tab: number) {
      owners.delete(tab);
    },
  };
}
