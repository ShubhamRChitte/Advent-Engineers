
  import { createRoot } from "react-dom/client";
  import App from "./App.tsx";
  import { BackToTop } from "./components/common/BackToTop";
  import "./index.css";
  import "./styles/responsive.css";

  createRoot(document.getElementById("root")!).render(<>
    <App />
    <BackToTop />
  </>);
  
