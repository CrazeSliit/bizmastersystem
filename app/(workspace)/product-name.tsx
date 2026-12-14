"use client";

import { useState } from "react";
import { divisionFor, divisions } from "@/lib/operations";

// Service groups from https://bizmastersolutions.lk/ and https://agentbizny.com/
const offerings = {
  "BIZ Tech Hub": [
    "AI Website Chatbot",
    "AI WhatsApp Chatbot",
    "ERP / POS / CRM",
    "AI Agents",
    "E-Commerce Platforms",
    "Web & Mobile Apps",
    "AI Integration",
    "Social Media & WhatsApp Integration",
  ],
  "BIZ Creative Forge": [
    "Brand Strategy",
    "Logo & Visual Identity Design",
    "Graphic Design",
    "Social Media Marketing",
    "Content Creation",
    "Digital Campaign Management",
  ],
  "BIZ Strategic Growth Center": [
    "Business Analysis",
    "Business Redesign",
    "Sales & Marketing Strategy",
    "Financial Planning & Execution",
    "Business Model Development",
    "Team Strategy",
  ],
  "BIZ Advisor": [
    "Business Registration",
    "Tax Consultancy",
    "Bookkeeping & Accounting",
    "Business Plan Development",
    "Human Resources Services",
    "Audit & Secretarial Services",
    "Legal Services",
    "Asset Management",
  ],
  "BIZ Investor & Venture Hub": [
    "Investor Matching",
    "Venture Concept Development",
    "Venture Business Planning",
    "Talent Sourcing",
    "Asset Owner Introductions",
    "Venture Operations Management",
  ],
  "BIZ Academy & Forum": [
    "Business Strategy Masterclass",
    "Sales Mastery Program",
    "Digital Marketing Bootcamp",
    "Technology & AI for Business",
    "Financial Intelligence Workshop",
    "Leadership & Team Development",
  ],
  "BIZny Call Agents": [
    "BIZny Call Center Agent (WhatsApp)",
    "BIZny Call Center Agent (Voice)",
    "BIZny Sales Agent (WhatsApp)",
    "BIZny Sales Agent (Voice)",
    "BIZny Personal Call Assistant (WhatsApp)",
    "BIZny Personal Call Assistant (Voice)",
  ],
  "BIZny Agentic Solutions": [
    "BIZny AI Sales Agent",
    "BIZny AI Marketing Agent",
    "BIZny AI Customer Support Agent",
    "BIZny AI HR Agent",
    "BIZny AI Finance Agent",
    "BIZny AI Operations Agent",
    "BIZny AI IT Agent",
    "BIZny AI Executive Assistant",
  ],
  "BIZny Business Systems": [
    "BIZny Agent BIZ MASTER (WhatsApp AI)",
    "BIZny WhatsApp OrderFlow (AI Order Agent)",
    "BIZny AI-to-AI Communication Hub",
    "BIZny ERP System",
  ],
  "BIZny Enterprise": ["BIZny Enterprise Deployment", "BIZny White-Label Solution"],
};

export function ProductName({
  title,
  category = "",
  team,
}: {
  title?: string;
  category?: string;
  team?: string;
}) {
  const [group, setGroup] = useState(category);
  const division = divisionFor(group);
  return (
    <>
      <label>
        Product or service name
        <input
          name="title"
          list="bizmaster-services"
          placeholder="Search Bizmaster or BIZny, or type a name"
          defaultValue={title}
          required
          maxLength={255}
          onChange={(event) => {
            const name = event.target.value;
            const match = Object.entries(offerings).find(([, names]) => names.includes(name));
            if (match) setGroup(match[0]);
            else if (!name) setGroup("");
          }}
        />
      </label>
      <datalist id="bizmaster-services">
        {Object.entries(offerings).flatMap(([group, names]) =>
          names.map((name) => <option key={name} value={name} label={group} />),
        )}
      </datalist>
      <label>
        Category
        <input
          name="category"
          list="bizmaster-groups"
          value={group}
          onChange={(event) => setGroup(event.target.value)}
          required
          maxLength={255}
        />
      </label>
      <datalist id="bizmaster-groups">
        {Object.keys(offerings).map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
      <label>
        Operations team
        {division ? (
          <input name="operationsTeam" readOnly value={division} />
        ) : (
          <select name="operationsTeam" required defaultValue={team ?? ""}>
            <option value="">Choose a team</option>
            {divisions.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        )}
      </label>
    </>
  );
}
