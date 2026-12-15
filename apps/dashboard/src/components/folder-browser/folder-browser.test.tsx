import { fireEvent, render, screen, within } from "@testing-library/react";
import { act } from "react";
import { describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "../../api/api-context/dashboard-api.js";
import { ApiError } from "../../api/http-api/http-api.js";
import type { FsListing } from "../../api/types.js";
import { FolderBrowser } from "./folder-browser.js";

const testCase1 = async (): Promise<void> => {
  const { fs, api } = makeApi();
  renderBrowser(api);
  expect(await screen.findByText("erp")).toBeDefined();
  expect(fs).toHaveBeenCalledWith(undefined, false);
  const nav = screen.getByRole("navigation", { name: "Folder path" });
  const home = within(nav).getByText("~");
  expect(home.getAttribute("aria-current")).toBe("page");
  const option = screen.getByRole("option", { name: /erp/ });
  expect(option.textContent).toContain("⎇");
  expect(screen.getByRole("option", { name: "notes" }).textContent).not.toContain("⎇");
};

const testCase2 = async (): Promise<void> => {
  const { fs, api } = makeApi();
  renderBrowser(api);
  await listbox();
  const first = screen.getByRole("option", { name: /erp/ });
  first.focus();
  fireEvent.keyDown(first, {
    key: "Enter",
  });
  const child = await screen.findByRole("option", { name: "src" });
  expect(document.activeElement).toBe(child);
  expect(fs).toHaveBeenCalledWith(`${HOME}/erp`, false);
  fireEvent.keyDown(document.activeElement ?? document.body, {
    key: "Backspace",
  });
  const parent = await screen.findByRole("option", { name: /erp/ });
  expect(document.activeElement).toBe(parent);
};

const testCase3 = async (): Promise<void> => {
  const { api } = makeApi();
  renderBrowser(api);
  await listbox();
  const first = screen.getByRole("option", { name: /erp/ });
  expect(first.getAttribute("tabindex")).toBe("0");
  fireEvent.keyDown(first, { key: "ArrowDown" });
  if (!(document.activeElement instanceof HTMLElement)) {
    throw new TypeError("expected focus on the second option");
  }
  expect(document.activeElement.textContent).toContain("notes");
  fireEvent.keyDown(document.activeElement, { key: "ArrowUp" });
  if (!(document.activeElement instanceof HTMLElement)) {
    throw new TypeError("expected focus back on the first option");
  }
  expect(document.activeElement.textContent).toContain("erp");
};

const testCase4 = async (): Promise<void> => {
  const { fs, api } = makeApi();
  renderBrowser(api, { initialPath: `${HOME}/erp` });
  expect(await screen.findByText("src")).toBeDefined();
  const nav = screen.getByRole("navigation", { name: "Folder path" });
  fireEvent.click(within(nav).getByRole("button", { name: "~" }));
  expect(await screen.findByText("erp")).toBeDefined();
  expect(fs).toHaveBeenCalledWith(undefined, false);
};

const testCase5 = async (): Promise<void> => {
  const { api } = makeApi();
  const { onSelect, onClose } = renderBrowser(api, {
    initialPath: `${HOME}/erp`,
  });
  expect(await screen.findByText("src")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Select folder" }));
  expect(onSelect).toHaveBeenCalledWith(`${HOME}/erp`);
  expect(onClose).toHaveBeenCalled();
};

const testCase6 = async (): Promise<void> => {
  const fs = vi
    .fn<DashboardApi["fs"]>()
    .mockRejectedValueOnce(ApiError({ code: "outside-home", message: "outside", status: 403 }))
    .mockResolvedValue(homeListing);
  const api = { fs } as unknown as DashboardApi;
  renderBrowser(api, { initialPath: "/etc" });
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toMatch(/outside your home directory/i);
  expect(await screen.findByText("erp")).toBeDefined();
};

const testCase7 = async (): Promise<void> => {
  const { fs, api } = makeApi();
  fs.mockImplementation((path) =>
    Promise.resolve(path === `${HOME}/erp` ? { ...erpListing, entries: [] } : homeListing),
  );
  renderBrowser(api);
  const first = await screen.findByRole("option", { name: /erp/ });
  first.focus();
  fireEvent.keyDown(first, { key: "Enter" });
  expect(await screen.findByText("No subfolders")).toBeDefined();
  expect(document.activeElement).toBe(screen.getByRole("listbox"));
  fireEvent.keyDown(document.activeElement ?? document.body, {
    key: "Backspace",
  });
  const parent = await screen.findByRole("option", { name: /erp/ });
  expect(document.activeElement).toBe(parent);
};

const testCase8 = async (): Promise<void> => {
  const { fs, api } = makeApi();
  const { onClose } = renderBrowser(api);
  const first = await screen.findByRole("option", { name: /erp/ });
  fs.mockRejectedValue(new Error("listing unavailable"));
  first.focus();
  fireEvent.keyDown(first, { key: "Enter" });
  await screen.findByRole("alert");
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" }));
  fireEvent.keyDown(document.activeElement ?? document.body, {
    key: "Escape",
  });
  expect(onClose).toHaveBeenCalledOnce();
};

const testCase9 = async (): Promise<void> => {
  const { fs, api } = makeApi();
  renderBrowser(api);
  const first = await screen.findByRole("option", { name: /erp/ });
  const pending = Promise.withResolvers<FsListing>();
  fs.mockReturnValue(pending.promise);
  first.focus();
  fireEvent.keyDown(first, { key: "Enter" });
  expect(screen.getByLabelText("loading folders")).toBeDefined();
  const field = screen.getByLabelText("or paste a path");
  field.focus();
  await act(async () => {
    pending.resolve(erpListing);
    await pending.promise;
  });
  expect(await screen.findByRole("option", { name: "src" })).toBeDefined();
  expect(document.activeElement).toBe(field);
};

const testCase10 = async (): Promise<void> => {
  const fs = vi
    .fn<DashboardApi["fs"]>()
    .mockResolvedValueOnce({ ...homeListing, truncated: true })
    .mockResolvedValue({ path: HOME, parent: null, entries: [] });
  const api = { fs } as unknown as DashboardApi;
  renderBrowser(api);
  expect(await screen.findByText("Showing the first 2000 folders")).toBeDefined();
  fireEvent.click(screen.getByRole("option", { name: /erp/ }));
  expect(await screen.findByText("No subfolders")).toBeDefined();
};

const testCase11 = async (): Promise<void> => {
  const { fs, api } = makeApi();
  renderBrowser(api);
  expect(await screen.findByText("erp")).toBeDefined();
  fireEvent.click(screen.getByLabelText("Show hidden"));
  expect(fs).toHaveBeenLastCalledWith(undefined, true);
};

const testCase12 = async (): Promise<void> => {
  const { fs, api } = makeApi();
  renderBrowser(api, { recentTargets: [`${HOME}/erp`, `${HOME}/notes`] });
  fireEvent.change(screen.getByLabelText(/recent/i), {
    target: { value: `${HOME}/erp` },
  });
  expect(await screen.findByText("src")).toBeDefined();
  expect(fs).toHaveBeenCalledWith(`${HOME}/erp`, false);
};

const testCase13 = async (): Promise<void> => {
  const { fs, api } = makeApi();
  renderBrowser(api);
  expect(await screen.findByText("erp")).toBeDefined();
  fireEvent.change(screen.getByLabelText(/or paste a path/i), {
    target: { value: `${HOME}/notes` },
  });
  fireEvent.submit(screen.getByLabelText(/or paste a path/i));
  expect(fs).toHaveBeenCalledWith(`${HOME}/notes`, false);
};

const HOME = "/home/op";

const homeListing: FsListing = {
  path: HOME,
  parent: null,
  entries: [
    { name: "erp", path: `${HOME}/erp`, isGit: true },
    { name: "notes", path: `${HOME}/notes`, isGit: false },
  ],
};

const erpListing: FsListing = {
  path: `${HOME}/erp`,
  parent: HOME,
  entries: [{ name: "src", path: `${HOME}/erp/src`, isGit: false }],
};

const dirFor = (path: string | undefined): FsListing =>
  path === `${HOME}/erp` ? erpListing : homeListing;

const makeApi = () => {
  const fs = vi
    .fn<DashboardApi["fs"]>()
    .mockImplementation((path) => Promise.resolve(dirFor(path)));
  return { fs, api: { fs } as unknown as DashboardApi };
};

const renderBrowser = (
  api: DashboardApi,
  props: Partial<React.ComponentProps<typeof FolderBrowser>> = {},
) => {
  const onSelect = vi.fn();
  const onClose = vi.fn();
  render(
    <FolderBrowser
      api={api}
      initialPath={null}
      recentTargets={[]}
      onSelect={onSelect}
      onClose={onClose}
      {...props}
    />,
  );
  return { onSelect, onClose };
};

const listbox = async (): Promise<HTMLElement> => {
  const list = await screen.findByRole("listbox");
  if (!(list instanceof HTMLElement)) {
    throw new TypeError("expected the folder listbox");
  }
  return list;
};

const testCase14 = async (initialPath: string | null): Promise<void> => {
  const { fs, api } = makeApi();
  fs.mockRejectedValue(new Error("listing unavailable"));
  const { onSelect, onClose } = renderBrowser(api, { initialPath });
  expect((await screen.findByRole("alert")).textContent).toContain("listing unavailable");
  expect(screen.queryByLabelText("loading folders")).toBeNull();
  const select = screen.getByRole("button", { name: "Select folder" });
  expect(select.hasAttribute("disabled")).toBe(true);
  fireEvent.click(select);
  expect(onSelect).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Cancel" })).toBeDefined();
  fs.mockResolvedValue(homeListing);
  fireEvent.click(screen.getByLabelText("Show hidden"));
  expect(await screen.findByRole("option", { name: /erp/ })).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(onClose).toHaveBeenCalledOnce();
};

const testCase15 = async (label: string): Promise<void> => {
  const { fs, api } = makeApi();
  renderBrowser(api, { recentTargets: [`${HOME}/erp`] });
  await listbox();
  const pending = Promise.withResolvers<FsListing>();
  fs.mockReturnValue(pending.promise);
  const control = screen.getByLabelText(label);
  control.focus();
  if (label === "Show hidden") {
    fireEvent.click(control);
  } else {
    fireEvent.change(control, { target: { value: `${HOME}/erp` } });
    if (label === "or paste a path") fireEvent.submit(control);
  }
  expect(screen.getByLabelText("loading folders")).toBeDefined();
  await act(async () => {
    pending.resolve(erpListing);
    await pending.promise;
  });
  expect(await screen.findByRole("option", { name: "src" })).toBeDefined();
  expect(document.activeElement).toBe(control);
};

describe("FolderBrowser", () => {
  it("opens at home with crumbs and git markers", testCase1);

  it("drills into a folder on Enter and climbs back on Backspace", testCase2);

  it("moves between options with arrow keys", testCase3);

  it("navigates home through the crumb", testCase4);

  it("selects the current folder into the target", testCase5);

  it("shows an alert for paths outside the home directory", testCase6);

  it.each([null, `${HOME}/unavailable`])(
    "settles a complete listing failure at %s with safe actions and existing recovery",
    testCase14,
  );

  it("keeps empty folders keyboard navigable back to their parent", testCase7);

  it("returns keyboard focus to Cancel after a complete navigation failure", testCase8);

  it("keeps the user's new focus when a pending navigation settles", testCase9);

  it.each(["Show hidden", "Recent folders", "or paste a path"])(
    "keeps focus on %s when its listing settles",
    testCase15,
  );

  it("notes a truncated listing and an empty folder", testCase10);

  it("reloads with hidden folders on toggle", testCase11);

  it("jumps to a recent target", testCase12);

  it("navigates to a pasted path", testCase13);
});
