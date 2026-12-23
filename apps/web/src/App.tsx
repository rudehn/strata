import { ToastProvider } from "@rudehn/ui";
import { Route, Routes } from "react-router";
import { EditorPage } from "./editor/EditorPage.tsx";
import { Notices } from "./editor/notices.ts";
import { Missing } from "./lib/Missing.tsx";
import { ModelsPage } from "./models/ModelsPage.tsx";
import { TrashPage } from "./models/TrashPage.tsx";
import { Shell } from "./shell/Shell.tsx";

export function App() {
  return (
    <ToastProvider>
      <Notices />
      <Routes>
        <Route element={<Shell />}>
          <Route path="/" element={<ModelsPage />} />
          <Route path="/trash" element={<TrashPage />} />
          <Route path="/models/:id/:node?" element={<EditorPage />} />
          <Route path="*" element={<Missing title="There is no such page" description="The address may be wrong." />} />
        </Route>
      </Routes>
    </ToastProvider>
  );
}
