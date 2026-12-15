// Test stub for Element.scrollIntoView, which jsdom does not implement.
export const setScrollIntoView = (value: () => void): void => {
  Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, value });
};
