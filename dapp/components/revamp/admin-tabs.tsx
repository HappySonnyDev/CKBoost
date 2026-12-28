"use client";

import {useLayoutEffect, useRef, type ReactNode} from "react";
import Link from "next/link";
import {ADMIN_NAVIGATION} from "@/lib/revamp/admin-navigation";
import styles from "./admin-overview.module.css";

function AdminTabs({active, children}: {active: string; children: ReactNode}) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const nav = ref.current!;
    const updateEdges = () => {
      nav.toggleAttribute("data-left", nav.scrollLeft > 1);
      nav.toggleAttribute("data-right", nav.scrollWidth - nav.clientWidth - nav.scrollLeft > 1);
    };
    const reveal = () => {
      const active = nav.querySelector<HTMLElement>('[aria-current="page"]');
      if (active) {
        const start = active.offsetLeft;
        const end = start + active.offsetWidth;
        if (start < nav.scrollLeft + 16) nav.scrollLeft = start - 16;
        else if (end > nav.scrollLeft + nav.clientWidth - 16) nav.scrollLeft = end - nav.clientWidth + 16;
      }
      updateEdges();
    };
    reveal();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(reveal);
    observer?.observe(nav);
    nav.addEventListener("scroll", updateEdges, {passive:true});
    return () => {
      observer?.disconnect();
      nav.removeEventListener("scroll", updateEdges);
    };
  }, [active]);

  return <nav ref={ref} className={styles.tabs} aria-label="Admin navigation">{children}</nav>;
}


export type AdminNavigationItem = {id: typeof ADMIN_NAVIGATION[number]["id"]; href: string};
export function localHref(value: string | undefined) {return value?.startsWith("/") && !value.startsWith("//") && !/[\\\u0000-\u0020]/.test(value) ? value : null;}

export function AdminFrame({active, navigation=ADMIN_NAVIGATION, children}: {
  active: AdminNavigationItem["id"]; navigation?: readonly AdminNavigationItem[]; children: ReactNode;
}) {
  const title = ADMIN_NAVIGATION.find(tab=>tab.id===active)?.label;
  return <main id="revamp-main" className={styles.main}>
    <header className={styles.hero}>
      <img src="/assets/revamp/admin-space.svg" width="1440" height="140" alt="" className={styles.space} />
      <div className={styles.heroContent}>
        <div className={styles.heroTitles}><span className={styles.adminLabel}>Platform Admin</span><h1>{title}</h1></div>
        <img src="/assets/revamp/admin-rabbit.svg" width="151" height="83" alt="" className={styles.rabbit} />
      </div>
    </header>
    <div className={styles.container} data-section={active}>
      <AdminTabs active={active}>{ADMIN_NAVIGATION.map(({id,label,href:tabHref})=>{
        const href = localHref(navigation.find(tab=>tab.id===id)?.href);
        const current = active===id ? "page" : undefined;
        return href ? <Link key={id} href={href} prefetch={href === tabHref ? undefined : false} aria-current={current}>{label}</Link> :
          <span key={id} aria-current={current} aria-disabled={!current || undefined}>{label}</span>;
      })}</AdminTabs>
      {children}
    </div>
  </main>;
}
