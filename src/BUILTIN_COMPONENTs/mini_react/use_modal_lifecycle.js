import { useEffect } from "react";

const ensureRegistry = () => {
  if (typeof window === "undefined") return null;
  if (!window.__openbridgeModalRegistry) {
    const open = new Set();
    window.__openbridgeModalRegistry = {
      open(id) {
        open.add(id);
      },
      close(id) {
        open.delete(id);
      },
      openIds() {
        return [...open];
      },
    };
  }
  return window.__openbridgeModalRegistry;
};

export const getModalRegistry = () => ensureRegistry();

export const useModalLifecycle = (id, isOpen) => {
  useEffect(() => {
    if (!isOpen) return undefined;
    const reg = ensureRegistry();
    if (!reg) return undefined;
    reg.open(id);
    return () => reg.close(id);
  }, [id, isOpen]);
};
