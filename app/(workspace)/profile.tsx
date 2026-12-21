import Link from "next/link";
import {
  Building2,
  ChevronRight,
  Clock3,
  Mail,
  ShieldCheck,
  SlidersHorizontal,
  UserRound,
} from "lucide-react";
import type { Member } from "@/lib/access";
import { ThemePicker } from "./theme";
import { Avatar } from "./avatar";
import { PhotoControls } from "./photo-controls";
import { Form } from "./controls";
import { Field, Heading } from "./shared";
import styles from "./profile.module.css";

export function Profile({ member }: { member: Member }) {
  const { organization, preferences } = member;
  const roles = [...new Set(member.assignments.map(({ role }) => role.name))];
  const notifications = preferences?.notificationPreferences as { email?: boolean } | null;

  return (
    <div className={styles.profile}>
      <Heading title="My profile" />
      <div className={styles.columns}>
        <section className={styles.identity}>
          <div className={styles.cover} />
          <div className={styles.initials} aria-hidden="true">
            <Avatar name={member.displayName} photo={member.profileImage} large />
          </div>
          <h2>{member.displayName}</h2>
          <p>{member.normalizedEmail}</p>
          <PhotoControls hasPhoto={!!member.profileImage} />
          <div className={styles.roles}>
            {roles.length
              ? roles.map((role) => <span key={role}>{role}</span>)
              : "No assigned roles"}
          </div>
          <div className={styles.details}>
            <Building2 aria-hidden="true" />
            <div>
              <small>Workspace</small>
              {organization.name}
            </div>
            <Clock3 aria-hidden="true" />
            <div>
              <small>Time zone</small>
              {organization.timezone}
            </div>
          </div>
          <Link href="/profile/security">
            <ShieldCheck aria-hidden="true" /> Account security <ChevronRight aria-hidden="true" />
          </Link>
        </section>
        <div className={styles.settings}>
          <Form action="profile.save" version={member.version} label="Save changes">
            <h2>
              <UserRound aria-hidden="true" /> Personal details
            </h2>
            <div className={styles.fields}>
              <Field name="name" label="Display name" required value={member.displayName} />
              <label>
                Phone
                <input
                  name="phone"
                  type="tel"
                  autoComplete="tel"
                  maxLength={32}
                  defaultValue={member.phone ?? ""}
                  placeholder="Add a phone number"
                />
              </label>
            </div>
            <h2>
              <SlidersHorizontal aria-hidden="true" /> Preferences
            </h2>
            <div className={styles.fields}>
              <Field
                name="locale"
                label="Locale"
                required
                value={member.locale}
                options={[
                  ["en-LK", "English (Sri Lanka)"],
                  ["en-GB", "English (UK)"],
                  ["en-US", "English (US)"],
                ]}
              />
              <Field
                name="dateFormat"
                label="Date format"
                required
                value={preferences?.dateFormat || "DD/MM/YYYY"}
              />
            </div>
            <ThemePicker className={styles.themes} />
            <label className={styles.updates}>
              <Mail aria-hidden="true" /> Email updates
              <input
                type="checkbox"
                role="switch"
                name="emailUpdates"
                defaultChecked={Boolean(notifications?.email)}
              />
            </label>
          </Form>
        </div>
      </div>
    </div>
  );
}
