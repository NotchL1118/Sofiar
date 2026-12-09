import "@sofia/panel/base.css"
import "./styles.css"
import { createRoot } from "react-dom/client"
import { App } from "./App"
import { OverlayApp } from "./OverlayApp"

document.documentElement.classList.toggle("is-mac", /Mac/.test(navigator.platform))
const overlay = new URLSearchParams(location.search).get("mode") === "overlay"
document.documentElement.classList.toggle("is-overlay", overlay)
createRoot(document.getElementById("root")!).render(overlay ? <OverlayApp /> : <App />)
