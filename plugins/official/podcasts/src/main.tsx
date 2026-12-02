import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import { render } from "solid-js/web";
import "@zoet/plugin-sdk/sidebar.css";
import "./styles/podcasts.css";
import { App } from "./App.tsx";

const root = document.getElementById("app");
if (root) {
  render(() => <App />, root);
}
