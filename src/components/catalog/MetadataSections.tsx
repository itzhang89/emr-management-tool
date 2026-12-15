import type { ReactNode } from "react";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { useT } from "@/i18n";

export function MetadataSections({ sections }: { sections: Array<{ label: string; body: ReactNode }> }) {
  return (
    <Tabs key={sections[0].label} defaultValue={sections[0].label} className="min-w-0">
      <TabsList className="workspace-scroll flex h-auto justify-start gap-4 overflow-x-auto rounded-none border-b bg-transparent p-0">
        {sections.map(({ label }) => (
          <TabsTrigger
            key={label}
            value={label}
            className="shrink-0 rounded-none border-b-2 border-transparent! px-0 py-2 text-[13px] data-[state=active]:border-primary! data-[state=active]:bg-transparent data-[state=active]:text-primary data-[state=active]:shadow-none"
          >
            {label}
          </TabsTrigger>
        ))}
      </TabsList>
      {sections.map(({ label, body }) => (
        <TabsContent
          forceMount
          key={label}
          value={label}
          className="mt-4 min-w-0 space-y-4 data-[state=inactive]:hidden"
        >
          {body}
        </TabsContent>
      ))}
    </Tabs>
  );
}

export function MetadataSearch({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const t = useT();
  return (
    <Input
      type="search"
      className="h-8 max-w-xs text-xs"
      aria-label={t("Filter fields")}
      placeholder={t("Filter fields")}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}
