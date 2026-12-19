import Image from "next/image";
import type { ReactNode } from "react";
import { Letterhead } from "../brand";
import styles from "./print-sheet.module.css";

const divisions = [
  "Biz Tech Hub",
  "Biz Advisor",
  "Biz Investor",
  "Biz Creative Force",
  "Biz Strategic Center",
  "Biz Academy & Forum",
];

export function PrintSheet({
  title,
  reference,
  report = false,
  children,
}: {
  title: string;
  reference: ReactNode;
  report?: boolean;
  children: ReactNode;
}) {
  return (
    <article className={report ? styles.report : styles.sheet} aria-label={title}>
      <div className={styles.masthead}>
        <Letterhead />
        <Image
          className={styles.watermark}
          src="/Picture1.png"
          width={464}
          height={548}
          alt=""
          loading="eager"
          unoptimized
        />
      </div>
      <div className={styles.body}>
        <div className={styles.heading}>
          <h1>{title}</h1>
          <div>{reference}</div>
        </div>
        {children}
      </div>
      <footer className={styles.footer}>
        <div>
          {divisions.map((name) => <span key={name}>{name}</span>)}
        </div>
      </footer>
    </article>
  );
}
