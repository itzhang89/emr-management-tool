import {
  Cloud,
  Database,
  FileCode2,
  History,
  KeyRound,
  LayoutDashboard,
  Layers3,
  Send,
  Settings,
  Sparkles,
  Table2
} from "lucide-react";

export type PageId =
  | "dashboard"
  | "submit"
  | "history"
  | "templates"
  | "clusters"
  | "s3"
  | "glue"
  | "ai"
  | "secrets"
  | "settings";

export interface NavItem {
  id: PageId;
  label: string;
  description: string;
  icon: typeof Cloud;
}

// The visual order also drives number shortcuts and previous/next navigation.
export const navigationGroups: { label: string; items: NavItem[] }[] = [
  {
    label: "Jobs",
    items: [
      { id: "history", label: "Job History", description: "Track and clone jobs", icon: History },
      { id: "submit", label: "Submit Job", description: "Template-driven submission", icon: Send },
      { id: "dashboard", label: "Dashboard", description: "Cluster job statistics", icon: LayoutDashboard },
      { id: "templates", label: "Templates", description: "Application and resource templates", icon: Layers3 }
    ]
  },
  {
    label: "Data",
    items: [
      { id: "s3", label: "S3 Browser", description: "Text file editing", icon: FileCode2 },
      { id: "glue", label: "DBHub", description: "Databases, connections & queries", icon: Table2 }
    ]
  },
  {
    label: "Resources",
    items: [
      { id: "clusters", label: "Virtual Clusters", description: "EMR on EKS clusters", icon: Database },
      { id: "secrets", label: "Secrets", description: "Account secrets and DB credentials", icon: KeyRound }
    ]
  }
];

export const bottomNavItems = [
  { id: "ai", label: "AI Assistant", description: "Chat, models, and MCP tools", icon: Sparkles },
  { id: "settings", label: "Settings", description: "AWS credentials", icon: Settings }
] satisfies NavItem[];

export const navigationItems: NavItem[] = [
  ...navigationGroups.flatMap((group) => group.items),
  ...bottomNavItems
];

export function getPageMeta(id: PageId) {
  const item = navigationItems.find((entry) => entry.id === id);
  if (!item) {
    throw new Error(`Unknown page id: ${id}`);
  }
  return item;
}
