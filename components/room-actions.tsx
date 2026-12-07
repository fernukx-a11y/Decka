"use client";

import { useState } from "react";
import { Check, Copy, LoaderCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useAppAuth } from "@/components/app-shell";

export function CopyRoomLinkButton() {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");

  async function copyRoomLink() {
    setError("");
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError("Не удалось скопировать ссылку.");
    }
  }

  return (
    <>
      <button
        type="button"
        aria-label="Скопировать ссылку на комнату"
        title="Скопировать ссылку на комнату"
        onClick={copyRoomLink}
      >
        {copied ? <Check size={18} /> : <Copy size={18} />}
      </button>
      {error && <span className="copy-error">{error}</span>}
    </>
  );
}

export function JoinRoomButton({ roomId }: { roomId: string }) {
  const router = useRouter();
  const { status, error: authError } = useAppAuth();
  const isAuthenticated = status === "authenticated";
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState("");

  async function joinRoom() {
    if (!isAuthenticated) {
      setError(authError || "Войдите в аккаунт, чтобы подключиться к комнате.");
      return;
    }

    setJoining(true);
    setError("");
    try {
      const response = await fetch(`/api/rooms/${roomId}/join`, {
        method: "POST",
        credentials: "same-origin",
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(data.error || "Не удалось подключиться к комнате.");
      }
      router.refresh();
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Не удалось подключиться к комнате.",
      );
    } finally {
      setJoining(false);
    }
  }

  return (
    <span className="room-join-wrap">
      <button
        className="primary-action room-join-action"
        type="button"
        onClick={joinRoom}
        disabled={joining || !isAuthenticated}
      >
        {joining && <LoaderCircle className="spin" size={16} />}
        {joining ? "Подключение..." : "Войти в комнату"}
      </button>
      {error && <small className="form-error">{error}</small>}
    </span>
  );
}
