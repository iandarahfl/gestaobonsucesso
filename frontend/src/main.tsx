import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { podeImportar } from "./api";
import { AuthProvider, useAuth } from "./auth";
import Layout from "./components/Layout";
import CentroCirurgico from "./pages/CentroCirurgico";
import Fila from "./pages/Fila";
import Importacoes from "./pages/Importacoes";
import Inicio from "./pages/Inicio";
import Leitos from "./pages/Leitos";
import Login from "./pages/Login";
import Sapc from "./pages/Sapc";
import Usuarios from "./pages/Usuarios";
import "./styles.css";

function Rotas() {
  const { usuario, carregando } = useAuth();
  if (carregando) return <div className="carregando tela-cheia">Carregando…</div>;
  if (!usuario) return <Login />;
  const so = (ok: boolean, el: ReactNode) => (ok ? el : <Navigate to="/" replace />);
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Inicio />} />
        <Route path="fila" element={<Fila />} />
        <Route path="sapc" element={<Sapc />} />
        <Route path="centro-cirurgico" element={<CentroCirurgico />} />
        <Route path="leitos" element={<Leitos />} />
        <Route path="importacoes" element={so(podeImportar(usuario.perfil), <Importacoes />)} />
        <Route path="usuarios" element={so(usuario.perfil === "superadmin", <Usuarios />)} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AuthProvider>
      <BrowserRouter>
        <Rotas />
      </BrowserRouter>
    </AuthProvider>
  </StrictMode>,
);
