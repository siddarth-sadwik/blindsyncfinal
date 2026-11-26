import React from 'react';
import { Bell } from 'lucide-react';

interface BrandLogoProps {
  stepBadge?: string;
  stepStyle?: 'sans' | 'marker';
  showNotification?: boolean;
  onNotificationClick?: () => void;
  onLogoClick?: () => void;
  layout?: 'stacked' | 'inline';
}

export const BrandLogo: React.FC<BrandLogoProps> = ({
  stepBadge,
  stepStyle = 'sans',
  showNotification = false,
  onNotificationClick,
  onLogoClick,
  layout = 'stacked',
}) => {
  if (layout === 'inline') {
    return (
      <div className="flex items-center justify-between w-full gap-3 py-1.5">
        <button
          type="button"
          onClick={onLogoClick}
          className="flex items-center cursor-pointer focus:outline-none"
        >
          {/* Official transparent BLINDSYNC text PNG from the pinned image */}
          <img
            src="/assets/aistudio/blindsync_text.png"
            alt="BLINDSYNC"
            className="h-9 sm:h-11 w-auto object-contain select-none drop-shadow-[2px_2px_0px_#000000]"
          />
        </button>

        {showNotification && (
          <button
            type="button"
            onClick={onNotificationClick}
            aria-label="Notifications"
            className="w-11 h-11 rounded-2xl bg-[#FF4081] border-[2.5px] border-black shadow-[3px_3px_0px_#000000] hover:translate-x-[-1px] hover:translate-y-[-1px] active:translate-x-[1.5px] active:translate-y-[1.5px] transition-transform flex items-center justify-center cursor-pointer shrink-0"
          >
            <Bell className="w-6 h-6 fill-white text-black stroke-[2.3]" />
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="relative flex items-center justify-center w-full max-w-[430px] mx-auto select-none pt-1 pb-4">
      {/* Larger, high-impact full original uncropped transparent PNG logo on starting/auth screens */}
      <img
        src="/assets/aistudio/blindsync_full_logo.png"
        alt="BlindSync"
        className="h-40 sm:h-48 w-auto max-w-[88%] object-contain drop-shadow-[3px_4px_0px_rgba(0,0,0,0.4)]"
      />

      {stepBadge && (
        <div
          className={`absolute right-1 bottom-2 text-white text-xl sm:text-2xl drop-shadow-[2px_2px_0px_#000000] ${
            stepStyle === 'marker'
              ? 'font-marker tracking-wider -rotate-2'
              : 'font-condensed font-extrabold tracking-wide'
          }`}
        >
          {stepBadge}
        </div>
      )}
    </div>
  );
};
