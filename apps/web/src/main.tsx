import React, { Suspense, lazy } from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createBrowserRouter, Navigate, RouterProvider, useLocation } from "react-router-dom";
import "video.js/dist/video-js.css";
import "./styles.css";
import { LiveSync } from "./components/LiveSync";
import { Toaster } from "./components/Toast";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { restoreSession } from "./lib/api";

// Paint the user's own wallpaper from the first frame, before any page code loads.
const cachedWallpaper = localStorage.getItem("awosanmo-wallpaper-cache");
if (cachedWallpaper && cachedWallpaper !== "none") document.body.style.backgroundImage = `url(${cachedWallpaper})`;

const savedTheme = localStorage.getItem("theme");
document.documentElement.dataset.theme = savedTheme === "light" ? "light" : "dark";

const Dashboard = lazy(() => import("./pages/Dashboard").then((module) => ({ default: module.Dashboard })));
const Login = lazy(() => import("./pages/Login").then((module) => ({ default: module.Login })));
const Player = lazy(() => import("./pages/Player").then((module) => ({ default: module.Player })));
const FileViewer = lazy(() => import("./pages/FileViewer").then((module) => ({ default: module.FileViewer })));
const TorrentDetail = lazy(() => import("./pages/TorrentDetail").then((module) => ({ default: module.TorrentDetail })));
const FilesPage = lazy(() => import("./pages/FilesPage").then((module) => ({ default: module.FilesPage })));
const SystemPage = lazy(() => import("./pages/SystemPage").then((module) => ({ default: module.SystemPage })));
const MusicPage = lazy(() => import("./pages/MusicPage").then((module) => ({ default: module.MusicPage })));

function Page({ children }: { children: React.ReactNode }) {
  const { pathname } = useLocation();
  // A locked session stays signed in but shows only the lock screen until the password is re-entered.
  if (localStorage.getItem("awosanmo-locked") === "1" && pathname !== "/lock" && pathname !== "/login") return <Navigate to="/lock" replace />;
  return <Suspense fallback={<div className="grid min-h-screen place-items-center text-slate-400">Loading...</div>}>{children}</Suspense>;
}

const queryClient = new QueryClient();
const router = createBrowserRouter([
  { path: "/", element: <Page><Dashboard /></Page> },
  { path: "/files", element: <Page><FilesPage /></Page> },
  { path: "/system", element: <Page><SystemPage /></Page> },
  { path: "/music", element: <Page><MusicPage /></Page> },
  { path: "/login", element: <Page><Login /></Page> },
  { path: "/lock", element: <Page><Login /></Page> },
  { path: "/torrents/:id", element: <Page><TorrentDetail /></Page> },
  { path: "/watch/:id", element: <Page><Player /></Page> },
  { path: "/view/:id", element: <Page><FileViewer /></Page> }
]);

async function start() {
  await restoreSession();
  ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      <ErrorBoundary>
        <QueryClientProvider client={queryClient}>
          <LiveSync />
          <RouterProvider router={router} />
          <Toaster />
        </QueryClientProvider>
      </ErrorBoundary>
    </React.StrictMode>
  );
}

void start();
