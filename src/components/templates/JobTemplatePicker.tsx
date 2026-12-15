import { useState } from "react";
import { Check, ChevronsUpDown, Layers, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useT } from "@/i18n";
import { recentTemplateIds } from "@/services/submitJobFormStorage";
import type { JobConfigTemplate } from "@/types/domain";

export type TemplateDestination = "appConfig" | "resources" | "create";
export function JobTemplatePicker({
  accountId,
  templates,
  selected,
  onSelect,
  onManage
}: {
  accountId?: string;
  templates: JobConfigTemplate[];
  selected?: JobConfigTemplate;
  onSelect: (id: string) => void;
  onManage?: (destination: TemplateDestination) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const recent = open && accountId ? recentTemplateIds(accountId) : [];
  const groups = [
    { title: t("Recently used"), items: recent.flatMap((id) => templates.filter((item) => item.id === id)) },
    { title: t("All templates"), items: templates.filter((item) => !recent.includes(item.id)) }
  ];
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          role="combobox"
          aria-label={t("Select template")}
          aria-expanded={open}
          variant="outline"
          className="h-[34px] w-full justify-between px-3 font-normal"
        >
          <span className="truncate" title={selected?.name}>
            {selected?.name ?? t("Select template")}
          </span>
          <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[max(360px,var(--radix-popover-trigger-width))] p-0">
        <Command loop>
          <CommandInput placeholder={t("Search templates")} />
          <CommandList>
            <CommandEmpty>{t("No matching templates")}</CommandEmpty>
            {groups.map(
              (group) =>
                group.items.length > 0 && (
                  <CommandGroup key={group.title} heading={group.title}>
                    {group.items.map((item) => (
                      <CommandItem
                        key={item.id}
                        value={item.id}
                        keywords={[item.name, item.description ?? ""]}
                        onSelect={() => {
                          onSelect(item.id);
                          setOpen(false);
                        }}
                      >
                        <Check className={item.id === selected?.id ? "size-4 shrink-0 text-primary" : "invisible size-4 shrink-0"} />
                        <span className="min-w-0 flex-1 truncate" title={item.description || item.name}>
                          {item.name}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {item.builtIn ? t("Built-in") : item.scope === "shared" ? t("Shared across accounts") : t("Current account")}
                        </span>
                      </CommandItem>
                    ))}
                  </CommandGroup>
                )
            )}
          </CommandList>
        </Command>
        {onManage && (
          <div className="flex justify-between border-t p-1">
            <Button variant="ghost" size="sm" onClick={() => onManage("create")}>
              <Plus className="size-4" />
              {t("New template")}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => onManage("appConfig")}>
              <Layers className="size-4" />
              {t("Manage templates")}
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
