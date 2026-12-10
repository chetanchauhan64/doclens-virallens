import type { DocumentInfo } from "@doclens/shared";
import { failure } from "./api";

export type Uploaded = { document: DocumentInfo; corpusRevision: number };

export function transfer(file: File, replacing: DocumentInfo | null, progress: (value: number | null) => void) {
  const data = new FormData();
  data.append("file", file);
  if (replacing) data.append("expectedVersion", String(replacing.version));
  return new Promise<Uploaded>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(replacing ? "PUT" : "POST", "/api/v1/documents" + (replacing ? "/" + replacing.id : ""));
    xhr.timeout = 90000;
    xhr.responseType = "json";
    xhr.upload.onprogress = (event) => progress(event.lengthComputable ? Math.round(event.loaded * 100 / event.total) : null);
    xhr.onload = () => xhr.status === 202 ? resolve(xhr.response as Uploaded) : reject(failure(xhr.status, xhr.response ?? {}));
    xhr.onerror = xhr.ontimeout = () => reject(new Error("The upload could not finish. Please retry."));
    xhr.send(data);
  });
}
