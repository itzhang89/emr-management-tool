import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";

type Choice = { value: string; label: string; title?: string };

export function SettingsChoices({
  label,
  value,
  choices,
  onChange,
  stretch = false
}: {
  label: string;
  value: string;
  choices: Choice[];
  onChange: (value: string) => void;
  stretch?: boolean;
}) {
  return (
    <RadioGroup
      aria-label={label}
      value={value}
      onValueChange={onChange}
      orientation="horizontal"
      className="flex gap-0.5 rounded-lg border bg-muted/60 p-0.5"
    >
      {choices.map((option) => (
        <label key={option.value} title={option.title} className={stretch ? "flex-1" : undefined}>
          <RadioGroupItem value={option.value} aria-label={option.title ?? option.label} className="peer sr-only" />
          <span className="flex h-7 cursor-pointer items-center justify-center rounded-md px-3 text-table font-medium text-muted-foreground transition-colors hover:text-foreground peer-data-[state=checked]:bg-card peer-data-[state=checked]:text-job-running peer-data-[state=checked]:shadow-sm peer-focus-visible:ring-2 peer-focus-visible:ring-ring">
            {option.label}
          </span>
        </label>
      ))}
    </RadioGroup>
  );
}
