import { SYMBOL_ICONS } from "@/lib/icon-resources";
import {
  type LucideIcon, createLucideIcon, Award, Briefcase, CalendarCheck, ChartColumn, ChartPie,
  Check, CirclePause, CirclePlay, CircleStop, Clapperboard, ClipboardCheck, ClipboardList,
  Clock, Compass, Flag, Goal, GraduationCap, Handshake, Lightbulb, Map, MapPin, Medal,
  Milestone, PackageCheck, Puzzle, Rocket, Route, Search, ShieldCheck, Sparkles, Target,
  Trophy, Users, Wallet, Waypoints,
} from "lucide-react";

// Lucide's 24-unit grid keeps the two custom flags in scale with the other icons.
// Both the outline and the checks inherit the chart's foreground colour.
const flagOutline = "M4 22V4Q8 2 12 4T20 4V16Q16 18 12 16T4 16";
const FlagCheckered = createLucideIcon("FlagCheckered", [
  ["path", { d: flagOutline, key: "flag" }],
  ["path", {
    // Inherit the SVG stroke (Lucide's color prop) for the squares as well.
    d: "M6 3.25v4 M14 4.75v4 M10 7.25v4 M18 8.75v4 M6 11.25v4 M14 12.75v4",
    strokeLinecap: "butt", strokeWidth: "4", key: "squares",
  }],
]);
const FlagCheck = createLucideIcon("FlagCheck", [
  ["path", { d: flagOutline, key: "flag" }],
  ["path", { d: "M8.5 9.5L11 12L15.5 7.5", key: "check" }],
]);

// Keep the original process symbols first, then add the rest of the resource
// panel's Lucide catalogue. Shared names keep their original position.
export const timelineIcons: Record<string, LucideIcon> = {
  Route, MapPin, ClipboardCheck, Clock, Search, Briefcase, ClipboardList, Users,
  Clapperboard, Wallet, ShieldCheck, ChartPie, ChartColumn, Rocket, Target, Flag, Check,
  FlagCheckered, FlagCheck, Trophy, Medal, Award, Goal, Milestone, Waypoints, Compass, Map,
  CalendarCheck, CirclePlay, CirclePause, CircleStop, Lightbulb, Puzzle, Handshake,
  GraduationCap, PackageCheck, Sparkles,
  ...Object.fromEntries(SYMBOL_ICONS.map(({ iconName, IconComponent }) => [iconName, IconComponent])),
};

export function timelineIconLabel(name: string) {
  if (name === "FlagCheckered") return "Checkered flag";
  if (name === "FlagCheck") return "Flag with check mark";
  return name.replace(/([a-z])([A-Z])/g, "$1 $2");
}

// An omitted icon keeps the historical flag default. "none" is an explicit choice.
export function resolveTimelineIcon(name?: string) {
  if (name === "none") return null;
  return name && Object.hasOwn(timelineIcons, name) ? timelineIcons[name] : Flag;
}
