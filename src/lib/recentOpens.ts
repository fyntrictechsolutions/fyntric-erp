import { doc, onSnapshot, setDoc } from "firebase/firestore";
import { useEffect, useState } from "react";
import { db } from "@/lib/firebase";

/**
 * When each person last opened each record, per list (e.g. projects), so their list can show the ones
 * they opened most recently on top. Kept in recentOpens/{uid}: only that person reads or writes it.
 */
export type RecentOpens = Record<string, number>;

export async function markOpened(uid: string, list: string, id: string) {
  await setDoc(doc(db(), "recentOpens", uid), { [list]: { [id]: Date.now() } }, { merge: true });
}

/** The signed-in person's last-opened times for one list, live. */
export function useRecentOpens(uid: string, list: string | undefined): RecentOpens {
  const [state, setState] = useState<{ key: string; opens: RecentOpens }>({ key: "", opens: {} });
  const key = list ? `${uid}:${list}` : "";
  useEffect(() => {
    if (!list || !uid) return;
    return onSnapshot(
      doc(db(), "recentOpens", uid),
      (snap) => setState({ key: `${uid}:${list}`, opens: (snap.get(list) as RecentOpens | undefined) ?? {} }),
      () => setState({ key: `${uid}:${list}`, opens: {} }),
    );
  }, [uid, list]);
  return state.key === key ? state.opens : {};
}

/** Last opened first; records never opened keep their usual order after them. */
export function byLastOpened<T extends { id: string }>(rows: T[], opens: RecentOpens): T[] {
  return rows
    .map((r, i) => ({ r, i, t: opens[r.id] ?? 0 }))
    .sort((a, b) => b.t - a.t || a.i - b.i)
    .map((x) => x.r);
}
