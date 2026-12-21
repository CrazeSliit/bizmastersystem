"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Camera, LoaderCircle } from "lucide-react";
import styles from "./profile.module.css";

export function PhotoControls({ hasPhoto }: { hasPhoto: boolean }) {
  const file = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const [busy, start] = useTransition();
  const [error, setError] = useState("");

  function update(photo?: File) {
    setError("");
    if (photo && photo.size > 5 * 1024 * 1024) return setError("Choose a photo up to 5 MB.");
    start(async () => {
      try {
        const response = await fetch("/api/profile/photo", {
          method: photo ? "POST" : "DELETE",
          body: photo,
        });
        if ([413, 415, 422].includes(response.status)) {
          setError("Choose a single JPEG, PNG or WebP up to 5 MB and 25 megapixels.");
          return;
        }
        if (!response.ok) throw new Error();
        router.refresh();
      } catch {
        setError("Could not update your photo. Please try again.");
      }
    });
  }

  return (
    <div className={styles.photoControls}>
      <input
        type="file"
        hidden
        ref={file}
        accept="image/jpeg,image/png,image/webp"
        aria-label="Profile photo"
        onChange={(event) => {
          const selected = event.target.files?.[0];
          event.target.value = "";
          if (selected) update(selected);
        }}
      />
      <button
        type="button"
        className="secondary"
        disabled={busy}
        onClick={() => file.current?.click()}
      >
        {busy ? <LoaderCircle className="spin" /> : <Camera />}
        {hasPhoto ? "Change photo" : "Upload photo"}
      </button>
      {hasPhoto && (
        <button
          type="button"
          className="link"
          disabled={busy}
          onClick={() => {
            if (confirm("Remove your profile photo?")) update();
          }}
        >
          Remove
        </button>
      )}
      <small>JPG, PNG or WebP · Up to 5 MB</small>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </div>
  );
}
