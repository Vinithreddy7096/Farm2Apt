import { useCallback, useEffect, useState } from "react";
import {
  shopError, shopRequest, type ResidentAccount, type SavedBasket, type SupportTicket, type TicketCategory,
} from "./residentApi";

export interface TicketDraft {
  category: TicketCategory;
  subject: string;
  description: string;
  order_id?: number;
}

/**
 * Favourites, saved baskets, support tickets and the account summary.
 * Each loads on its own and stays `null` if its endpoint is unavailable, so the shop still works without it.
 */
export default function useResidentExtras(online: boolean, enabled: boolean) {
  const [favorites, setFavorites] = useState<Set<number> | null>(null);
  const [baskets, setBaskets] = useState<SavedBasket[] | null>(null);
  const [tickets, setTickets] = useState<SupportTicket[] | null>(null);
  const [account, setAccount] = useState<ResidentAccount | null>(null);
  const [reloads, setReloads] = useState(0);

  useEffect(() => {
    if (!online || !enabled) return;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    function load<T>(path: string, set: (value: T | null) => void) {
      shopRequest<T>(path, options).then(
        (value) => { if (!controller.signal.aborted) set(value); },
        () => { if (!controller.signal.aborted) set(null); },
      );
    }
    load<{ favorites: number[] }>("favorites/", (value) => setFavorites(value ? new Set(value.favorites) : null));
    load<{ baskets: SavedBasket[] }>("baskets/", (value) => setBaskets(value?.baskets ?? null));
    load<{ tickets: SupportTicket[] }>("support/tickets/", (value) => setTickets(value?.tickets ?? null));
    load<ResidentAccount>("account/", setAccount);
    return () => controller.abort();
  }, [online, enabled, reloads]);

  const toggleFavorite = useCallback(async (productId: number) => {
    const saved = favorites?.has(productId);
    setFavorites((current) => {
      if (!current) return current;
      const next = new Set(current);
      if (saved) next.delete(productId); else next.add(productId);
      return next;
    });
    try {
      if (saved) await shopRequest("favorites/" + productId + "/", { method: "DELETE" });
      else await shopRequest("favorites/", { body: { product_id: productId } });
      return "";
    } catch (cause) {
      // Put the heart back the way the server has it.
      setFavorites((current) => {
        if (!current) return current;
        const next = new Set(current);
        if (saved) next.add(productId); else next.delete(productId);
        return next;
      });
      return shopError(cause);
    }
  }, [favorites]);

  const saveBasket = useCallback(async (input: { name: string; apartment_id: number; items: Array<{ pack_id: number; quantity: number }> }) => {
    const created = await shopRequest<SavedBasket>("baskets/", { body: input });
    setBaskets((current) => [created, ...(current ?? [])]);
    return created;
  }, []);

  const updateBasket = useCallback(async (id: number, change: Partial<Pick<SavedBasket, "name" | "active">>) => {
    const updated = await shopRequest<SavedBasket>("baskets/" + id + "/", { method: "PATCH", body: change });
    setBaskets((current) => current?.map((entry) => entry.id === id ? updated : entry) ?? current);
    return updated;
  }, []);

  const deleteBasket = useCallback(async (id: number) => {
    await shopRequest("baskets/" + id + "/", { method: "DELETE" });
    setBaskets((current) => current?.filter((entry) => entry.id !== id) ?? current);
  }, []);

  const createTicket = useCallback(async (draft: TicketDraft, requestKey: string) => {
    const created = await shopRequest<SupportTicket>("support/tickets/", { body: { ...draft, request_key: requestKey } });
    setTickets((current) => [created, ...(current ?? []).filter((entry) => entry.id !== created.id)]);
    return created;
  }, []);

  return {
    favorites, baskets, tickets, account,
    toggleFavorite, saveBasket, updateBasket, deleteBasket, createTicket,
    reload: () => setReloads((value) => value + 1),
  };
}

export type ResidentExtras = ReturnType<typeof useResidentExtras>;
