import { AGENT_RESPONSE_LANGUAGES } from "@paperclipai/shared";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const NONE = "__none__";

interface AgentResponseLanguageSelectProps {
  id: string;
  value: string | null;
  onChange: (value: string | null) => void;
  /** Label of the "no explicit choice" entry. */
  noneLabel: string;
  disabled?: boolean;
}

export function AgentResponseLanguageSelect({
  id,
  value,
  onChange,
  noneLabel,
  disabled,
}: AgentResponseLanguageSelectProps) {
  return (
    <Select
      value={value ?? NONE}
      onValueChange={(next) => onChange(next === NONE ? null : next)}
      disabled={disabled}
    >
      <SelectTrigger id={id} className="w-64" aria-label="Agent response language">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NONE}>{noneLabel}</SelectItem>
        {AGENT_RESPONSE_LANGUAGES.map((language) => (
          <SelectItem key={language.code} value={language.code}>
            {language.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
