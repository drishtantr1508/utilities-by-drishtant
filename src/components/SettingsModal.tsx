import React, { useState } from 'react';
import { Check, SlidersHorizontal, Vibrate, X } from 'lucide-react';
import {
  getScrollHapticPreset,
  ScrollHapticPreset,
  setScrollHapticPreset,
  triggerHaptic,
} from '../utils/haptics';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const PRESETS: Array<{
  id: ScrollHapticPreset;
  label: string;
  desc: string;
}> = [
  {
    id: 'none',
    label: 'None',
    desc: 'Disable scroll ticks and end-of-scroll clicks.',
  },
  {
    id: 'subtle',
    label: 'Subtle',
    desc: 'Gentle, airy detents with a soft end-of-scroll click.',
  },
  {
    id: 'tight',
    label: 'Tight',
    desc: 'Crisp, pronounced mechanical ticks and firm end click.',
  },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({ isOpen, onClose }) => {
  const [preset, setPreset] = useState<ScrollHapticPreset>(() => getScrollHapticPreset());

  if (!isOpen) return null;

  const handleSelect = (next: ScrollHapticPreset) => {
    setPreset(next);
    setScrollHapticPreset(next);
    if (next !== 'none') {
      triggerHaptic('scroll_tick');
    } else {
      triggerHaptic('click');
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="ops-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 420 }}>
        <div className="ops-modal-header">
          <div className="ops-modal-title-group">
            <SlidersHorizontal size={17} />
            <div>
              <h3 className="ops-modal-title">Preferences</h3>
              <span className="ops-modal-sub">Haptics & tactile feedback</span>
            </div>
          </div>

          <div className="ops-header-btns">
            <button onClick={onClose} className="ops-icon-btn" title="Close">
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="ops-modal-body" style={{ gap: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.82rem', fontWeight: 600, color: 'var(--color-text-primary)' }}>
            <Vibrate size={15} />
            <span>Scrolling Feedback</span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {PRESETS.map((item) => {
              const active = preset === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelect(item.id)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    width: '100%',
                    padding: '12px 14px',
                    borderRadius: 10,
                    border: active ? '1.5px solid var(--color-text-primary)' : '1px solid var(--color-border)',
                    background: active ? 'var(--color-bg)' : 'var(--color-surface)',
                    color: 'var(--color-text-primary)',
                    textAlign: 'left',
                    cursor: 'pointer',
                    transition: 'all 0.15s ease',
                  }}
                >
                  <div>
                    <div style={{ fontSize: '0.9rem', fontWeight: 600 }}>{item.label}</div>
                    <div style={{ fontSize: '0.76rem', color: 'var(--color-text-muted)', marginTop: 2 }}>
                      {item.desc}
                    </div>
                  </div>
                  {active && <Check size={16} />}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
