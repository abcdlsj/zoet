import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import { suppressWebContextMenu } from "@zoet/plugin-sdk";
import { render } from "solid-js/web";
import { App } from "./App";
import { SettingsWindow } from "./components/SettingsWindow";
import "./styles/tokens.css";
import "./styles/app.css";
import "./styles/pure-glass-cinema.css";
import "./styles/mobile.css";

suppressWebContextMenu();

const params = new URLSearchParams(window.location.search);
const isSettingsWindow = params.get("window") === "settings";

const root = document.getElementById("root");
if (root) {
  render(() => (isSettingsWindow ? <SettingsWindow /> : <App />), root);
}
