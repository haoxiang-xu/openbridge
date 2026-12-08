import { fireEvent, render, screen } from "@testing-library/react";
import { ConfigContext, LocaleContext } from "../../CONTAINERs/config/context";
import { SettingsModal } from "./settings_modal";

jest.mock("../../BUILTIN_COMPONENTs/modal/modal", () => ({
  __esModule: true,
  default: ({ open, children }) => (open ? <div>{children}</div> : null),
}));

jest.mock("../../BUILTIN_COMPONENTs/input/button", () => ({
  __esModule: true,
  default: ({ label, onClick = () => {} }) => (
    <button onClick={onClick}>{label}</button>
  ),
}));

jest.mock("./appearance", () => ({
  __esModule: true,
  AppearanceSettings: () => <div>Appearance Content</div>,
}));


jest.mock("./local_storage", () => ({
  __esModule: true,
  LocalStorageSettings: () => <div>Local Storage Content</div>,
}));



jest.mock("./app_update", () => ({
  __esModule: true,
  AppUpdateSettings: () => <div>Update Content</div>,
}));




const renderSettingsModal = (props = {}) =>
  render(
    <ConfigContext.Provider value={{ theme: {}, onThemeMode: "light_mode" }}>
      <LocaleContext.Provider value={{ locale: "en", setLocale: jest.fn() }}>
        <SettingsModal open onClose={jest.fn()} {...props} />
      </LocaleContext.Provider>
    </ConfigContext.Provider>,
  );

describe("SettingsModal", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  test("shows the Update page by default", async () => {
    renderSettingsModal();

    expect(await screen.findByText("Update")).toBeInTheDocument();
  });

  test("opens the Update page without feature flag configuration", async () => {
    renderSettingsModal();

    fireEvent.click(await screen.findByRole("button", { name: "Update" }));
    expect(await screen.findByText("Update Content")).toBeInTheDocument();
  });

  test("lists only Appearance, Local Storage and Update", async () => {
    renderSettingsModal();

    await screen.findByText("Appearance Content");
    for (const name of ["Appearance", "Local Storage", "Update"]) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    }
    for (const name of ["Model Providers", "Memory", "Runtime", "Token Usage"]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
  });
});
