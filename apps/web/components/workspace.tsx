"use client";

import { useState } from "react";
import type { User } from "@doclens/shared";
import { api } from "../lib/api";
import { Brand } from "./brand";

export function Workspace({ user }: { user: User }) {
  const [error, setError] = useState("");
  async function logout() {
    try {
      await api("/auth/logout", "POST");
      window.location.replace("/login");
    } catch {
      setError("Sign-out could not be completed. Please retry.");
    }
  }
  return <main className="p-8">
    <Brand href="/app" />
    <h1 className="my-5 text-2xl font-semibold">Your workspace</h1>
    <p>{user.email}</p>
    <button className="primary my-5" onClick={logout}>Sign out</button>
    {error && <p role="alert">{error}</p>}
  </main>;
}
