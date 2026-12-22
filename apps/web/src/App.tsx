import { Route, Routes } from "react-router";
import { Missing } from "./lib/Missing.tsx";
import { ModelPage } from "./models/ModelPage.tsx";
import { ModelsPage } from "./models/ModelsPage.tsx";
import { TrashPage } from "./models/TrashPage.tsx";
import { Shell } from "./shell/Shell.tsx";

export function App() {
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route path="/" element={<ModelsPage />} />
        <Route path="/trash" element={<TrashPage />} />
        <Route path="/models/:id" element={<ModelPage />} />
        <Route path="*" element={<Missing title="There is no such page" description="The address may be wrong." />} />
      </Route>
    </Routes>
  );
}
