import React from 'react';
import {
  Heart,
  Dumbbell,
  Coffee,
  Trophy,
  Mic,
  Video,
  Headphones,
  MessageSquare,
  Zap,
  Compass,
  Users,
  Sparkles,
} from 'lucide-react';

export type IllustrationVariant =
  | 'blind_date_dining'
  | 'blind_friend_1v1'
  | 'blind_online_meet'
  | 'blind_sneak_out'
  | 'blind_gc_squad'
  | 'radar_5km'
  | 'custom';

interface CustomPlaceholderBoxProps {
  label: string;
  color?: string;
  variant?: IllustrationVariant;
  heightClass?: string;
}

export const CustomPlaceholderBox: React.FC<CustomPlaceholderBoxProps> = ({
  label,
  color = '#FFE8D6',
  variant = 'custom',
  heightClass = 'h-28',
}) => {
  if (variant === 'blind_date_dining') {
    return (
      <div
        className={`w-full ${heightClass} rounded-2xl border-[2.5px] border-black shadow-[3px_3px_0px_#000000] relative overflow-hidden flex flex-col items-center justify-between p-3 select-none`}
        style={{ backgroundColor: color }}
      >
        {/* Top Hanging Cafe Lamp & Floating Heart Badge */}
        <div className="w-full flex items-center justify-between px-1">
          <span className="px-2 py-0.5 rounded-md bg-black text-white font-mono-num text-[10px] font-bold uppercase tracking-wider">
            18+ CAFE DROP
          </span>
          <div className="w-7 h-7 rounded-full bg-[#FF4081] border-2 border-black shadow-[2px_2px_0px_#000] flex items-center justify-center">
            <Heart className="w-3.5 h-3.5 fill-white text-white" />
          </div>
        </div>

        {/* Custom Pop-Art Vector SVG: Two Mystery Diners at Table */}
        <svg
          viewBox="0 0 220 76"
          className="w-full h-16 overflow-visible"
          aria-label={label}
        >
          {/* Left Diner Silhouette */}
          <circle cx="42" cy="26" r="15" fill="#0052FF" stroke="#000000" strokeWidth="3" />
          <text
            x="42"
            y="31"
            textAnchor="middle"
            fill="#FFFFFF"
            fontSize="14"
            fontWeight="900"
            fontFamily="Plus Jakarta Sans, sans-serif"
          >
            ?
          </text>
          <path
            d="M18 72 C18 50, 66 50, 66 72 Z"
            fill="#FF5500"
            stroke="#000000"
            strokeWidth="3"
          />

          {/* Center Bistro Table & Warm Lamp */}
          <rect
            x="80"
            y="46"
            width="60"
            height="7"
            rx="3.5"
            fill="#000000"
          />
          <rect x="107" y="53" width="6" height="20" fill="#000000" />
          {/* Two Espresso Cups */}
          <rect
            x="88"
            y="36"
            width="12"
            height="10"
            rx="2"
            fill="#FFFFFF"
            stroke="#000000"
            strokeWidth="2.5"
          />
          <rect
            x="120"
            y="36"
            width="12"
            height="10"
            rx="2"
            fill="#FFB800"
            stroke="#000000"
            strokeWidth="2.5"
          />

          {/* Right Diner Silhouette */}
          <circle cx="178" cy="26" r="15" fill="#FF4081" stroke="#000000" strokeWidth="3" />
          <text
            x="178"
            y="31"
            textAnchor="middle"
            fill="#FFFFFF"
            fontSize="14"
            fontWeight="900"
            fontFamily="Plus Jakarta Sans, sans-serif"
          >
            ?
          </text>
          <path
            d="M154 72 C154 50, 202 50, 202 72 Z"
            fill="#88FF22"
            stroke="#000000"
            strokeWidth="3"
          />
        </svg>
      </div>
    );
  }

  if (variant === 'blind_friend_1v1') {
    return (
      <div
        className={`w-full ${heightClass} rounded-xl border-2 border-black shadow-[2px_2px_0px_#000] p-3 flex flex-col items-center justify-between select-none`}
        style={{ backgroundColor: color }}
      >
        <div className="flex items-center gap-2">
          <div className="w-10 h-10 rounded-xl bg-[#FF5500] border-2 border-black shadow-[2px_2px_0px_#000] flex items-center justify-center text-white">
            <Dumbbell className="w-5 h-5 stroke-[2.5]" />
          </div>
          <div className="w-10 h-10 rounded-xl bg-[#FFB800] border-2 border-black shadow-[2px_2px_0px_#000] flex items-center justify-center text-black">
            <Trophy className="w-5 h-5 stroke-[2.5]" />
          </div>
          <div className="w-10 h-10 rounded-xl bg-[#0052FF] border-2 border-black shadow-[2px_2px_0px_#000] flex items-center justify-center text-white">
            <Coffee className="w-5 h-5 stroke-[2.5]" />
          </div>
        </div>
        <span className="px-2.5 py-0.5 rounded-full bg-white border-[1.5px] border-black text-[10px] font-extrabold uppercase tracking-wide text-black">
          {label}
        </span>
      </div>
    );
  }

  if (variant === 'blind_online_meet') {
    return (
      <div
        className={`w-full ${heightClass} rounded-xl border-2 border-black shadow-[2px_2px_0px_#000] p-2 grid grid-cols-2 gap-1.5 select-none`}
        style={{ backgroundColor: color }}
      >
        <div className="rounded-lg bg-[#7B1FA2] border-[1.5px] border-black flex items-center justify-center text-white">
          <Mic className="w-4 h-4 stroke-[2.5]" />
        </div>
        <div className="rounded-lg bg-[#FF5500] border-[1.5px] border-black flex items-center justify-center text-white">
          <Video className="w-4 h-4 stroke-[2.5]" />
        </div>
        <div className="rounded-lg bg-[#0052FF] border-[1.5px] border-black flex items-center justify-center text-white">
          <Headphones className="w-4 h-4 stroke-[2.5]" />
        </div>
        <div className="rounded-lg bg-[#88FF22] border-[1.5px] border-black flex items-center justify-center text-black">
          <MessageSquare className="w-4 h-4 stroke-[2.5]" />
        </div>
      </div>
    );
  }

  if (variant === 'blind_sneak_out') {
    return (
      <div
        className={`w-full ${heightClass} rounded-xl border-2 border-black shadow-[2px_2px_0px_#000] p-3 flex flex-col items-center justify-between select-none`}
        style={{ backgroundColor: color }}
      >
        <div className="flex items-center gap-2">
          <div className="w-11 h-11 rounded-2xl bg-[#FF5500] border-2 border-black shadow-[2px_2px_0px_#000] flex items-center justify-center text-white -rotate-6">
            <Zap className="w-6 h-6 fill-white stroke-[2.2]" />
          </div>
          <div className="w-11 h-11 rounded-2xl bg-[#0052FF] border-2 border-black shadow-[2px_2px_0px_#000] flex items-center justify-center text-white rotate-6">
            <Compass className="w-6 h-6 stroke-[2.2]" />
          </div>
        </div>
        <span className="px-2.5 py-0.5 rounded-full bg-black text-white text-[10px] font-extrabold uppercase tracking-wide">
          {label}
        </span>
      </div>
    );
  }

  if (variant === 'blind_gc_squad') {
    const colors = ['#0052FF', '#FF5500', '#FF4081', '#88FF22', '#7B1FA2'];
    return (
      <div
        className={`w-full ${heightClass} rounded-xl border-2 border-black shadow-[2px_2px_0px_#000] p-3 flex flex-col items-center justify-between select-none`}
        style={{ backgroundColor: color }}
      >
        <div className="flex items-center -space-x-2 pt-1">
          {colors.map((c, idx) => (
            <div
              key={idx}
              className="w-8 h-8 rounded-full border-2 border-black shadow-[1.5px_1.5px_0px_#000] flex items-center justify-center font-mono-num text-[11px] font-extrabold text-white"
              style={{ backgroundColor: c }}
            >
              <Users className="w-3.5 h-3.5 stroke-[2.5]" />
            </div>
          ))}
        </div>
        <span className="px-2.5 py-0.5 rounded-full bg-white border-[1.5px] border-black text-[10px] font-extrabold uppercase tracking-wide text-black">
          {label}
        </span>
      </div>
    );
  }

  if (variant === 'radar_5km') {
    return (
      <div
        className="w-full py-3 px-4 rounded-2xl border-2 border-black shadow-[3px_3px_0px_#000] flex items-center justify-between gap-3"
        style={{ backgroundColor: color }}
      >
        <div className="flex items-center gap-2.5">
          <div className="relative w-9 h-9 rounded-full bg-[#88FF22] border-2 border-black flex items-center justify-center">
            <span className="w-3 h-3 rounded-full bg-black" />
          </div>
          <div className="text-left">
            <div className="font-condensed font-black text-base uppercase leading-none text-black">
              5KM NEIGHBORHOOD RADAR ACTIVE
            </div>
            <div className="text-xs font-semibold text-black/75 mt-0.5">{label}</div>
          </div>
        </div>
        <span className="px-2.5 py-1 rounded-full bg-black text-[#88FF22] font-mono-num text-[11px] font-bold uppercase">
          LIVE
        </span>
      </div>
    );
  }

  return (
    <div
      className={`w-full ${heightClass} rounded-xl border-2 border-black shadow-[2px_2px_0px_#000] p-3 flex flex-col items-center justify-center gap-1.5 text-center select-none`}
      style={{ backgroundColor: color }}
    >
      <Sparkles className="w-6 h-6 text-black stroke-[2.3]" />
      <span className="font-condensed font-black text-xs uppercase tracking-wide text-black">
        {label}
      </span>
    </div>
  );
};
