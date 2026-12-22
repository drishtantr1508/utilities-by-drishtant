import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppItem, BackGestureState } from '../types';
import { 
  ArrowLeft, 
  X, 
  RotateCw, 
  ExternalLink, 
  Camera, 
  Calculator, 
  FileText,
  Home
} from 'lucide-react';

export interface ToolTab {
  app: AppItem;
  iframeKey: number;
}

interface InAppToolViewProps {
  tabs: ToolTab[];
  activeTabId: string;
  backGesture?: BackGestureState | null;
  onSelectTab: (tabId: string) => void;
  onCloseTab: (appId: string) => void;
  onReloadTab: (appId: string) => void;
  onReturnHome: () => void;
}

export const InAppToolView: React.FC<InAppToolViewProps> = ({
  tabs,
  activeTabId,
  backGesture,
  onSelectTab,
  onCloseTab,
  onReloadTab,
  onReturnHome,
}) => {
  const [fullscreenTabs, setFullscreenTabs] = useState<Record<string, boolean>>({});
  const [scrollCollapsedTabs, setScrollCollapsedTabs] = useState<Record<string, boolean>>({});
  const canvasRef = useRef<HTMLElement | null>(null);
  const prevCollapsedRef = useRef<boolean>(false);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (activeTabId === 'home') return;
      if (event.data?.type === 'UTILITIES_FULLSCREEN') {
        const active = Boolean(event.data.active);
        setFullscreenTabs((prev) => ({ ...prev, [activeTabId]: active }));
      } else if (event.data?.type === 'UTILITIES_SCROLL') {
        const shouldCollapse = event.data.direction === 'down' && !event.data.atTop;
        setScrollCollapsedTabs((prev) =>
          prev[activeTabId] === shouldCollapse ? prev : { ...prev, [activeTabId]: shouldCollapse }
        );
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [activeTabId]);

  const isToolFullscreen = activeTabId !== 'home' && Boolean(fullscreenTabs[activeTabId]);
  const isScrollCollapsed = activeTabId !== 'home' && Boolean(scrollCollapsedTabs[activeTabId]);

  // Smoothly glide canvas via GPU translate3d without per-frame iframe resizing
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || isToolFullscreen) {
      prevCollapsedRef.current = isScrollCollapsed;
      return;
    }

    const wasCollapsed = prevCollapsedRef.current;
    prevCollapsedRef.current = isScrollCollapsed;
    if (wasCollapsed === isScrollCollapsed) return;

    let timer: ReturnType<typeof setTimeout>;
    if (isScrollCollapsed) {
      // Expanding canvas upward: start inverted by +53px, then glide to 0
      canvas.style.transition = 'none';
      canvas.style.transform = 'translate3d(0, 53px, 0)';
      void canvas.offsetHeight;
      canvas.style.transition = 'transform 0.22s cubic-bezier(0.22, 1, 0.36, 1)';
      canvas.style.transform = 'translate3d(0, 0, 0)';
    } else {
      // Restoring navbar: keep full-height during slide down, then settle below navbar
      canvas.style.top = 'env(safe-area-inset-top, 0px)';
      canvas.style.transition = 'none';
      canvas.style.transform = 'translate3d(0, 0, 0)';
      void canvas.offsetHeight;
      canvas.style.transition = 'transform 0.22s cubic-bezier(0.22, 1, 0.36, 1)';
      canvas.style.transform = 'translate3d(0, 53px, 0)';
      timer = setTimeout(() => {
        if (canvasRef.current) {
          canvasRef.current.style.transition = 'none';
          canvasRef.current.style.transform = '';
          canvasRef.current.style.top = '';
        }
      }, 230);
    }

    return () => {
      clearTimeout(timer);
    };
  }, [isScrollCollapsed, isToolFullscreen]);

  if (tabs.length === 0) return null;

  const currentTab = tabs.find((t) => t.app.id === activeTabId);
  const targetApp = currentTab ? currentTab.app : tabs[0].app;

  const isGestureActive = Boolean(backGesture?.active);
  const progress = isGestureActive ? backGesture?.progress ?? 0 : 0;
  const isTargetHome = backGesture?.destinationTabId === 'home';
  const edge = backGesture?.edge ?? 0;
  const translateXSign = edge === 0 ? 1 : -1;

  const renderIcon = (iconName: string, size = 13) => {
    switch (iconName) {
      case 'camera':
        return <Camera size={size} />;
      case 'calculator':
        return <Calculator size={size} />;
      case 'file-text':
        return <FileText size={size} />;
      default:
        return <Camera size={size} />;
    }
  };

  const wrapperStyle: React.CSSProperties = {
    display: activeTabId === 'home' ? 'none' : 'flex',
    ...(isGestureActive && isTargetHome
      ? {
          transform: `scale(${1 - progress * 0.08}) translateX(${progress * 28 * translateXSign}px)`,
          borderRadius: `${Math.round(progress * 24)}px`,
          boxShadow: `0 16px 48px rgba(0, 0, 0, ${0.15 + progress * 0.35})`,
          overflow: 'hidden',
          transition: progress === 0 ? 'transform 0.25s cubic-bezier(0.2, 0, 0, 1), border-radius 0.25s ease, box-shadow 0.25s ease' : 'none',
          willChange: 'transform, border-radius',
        }
      : {
          transform: 'none',
          borderRadius: '0px',
          boxShadow: 'none',
          transition: 'transform 0.25s cubic-bezier(0.2, 0, 0, 1), border-radius 0.25s ease, box-shadow 0.25s ease',
        }),
  };

  return (
    <div
      className={`in-app-tool-wrapper ${isToolFullscreen ? 'is-tool-fullscreen' : ''} ${isScrollCollapsed ? 'is-navbar-collapsed' : ''}`}
      style={wrapperStyle}
    >
      {/* Sleek Top Navigation Bar */}
      <header className="tool-navbar">
        <div className="tool-navbar-inner">
          {/* Home / Back Action */}
          <button
            onClick={onReturnHome}
            className="tool-nav-btn tool-home-btn"
            title="Return to Catalog (Home)"
          >
            <ArrowLeft size={15} />
            <span className="tool-home-label">Home</span>
          </button>

          {/* Tab Strip */}
          <div className="tool-tabs-scroller">
            <button
              onClick={onReturnHome}
              className={`tool-tab-pill ${activeTabId === 'home' ? 'active' : ''}`}
              title="Catalog Dashboard"
            >
              <Home size={13} />
              <span>Catalog</span>
            </button>

            {tabs.map((tab) => {
              const isActive = activeTabId === tab.app.id;
              return (
                <div
                  key={tab.app.id}
                  className={`tool-tab-pill ${isActive ? 'active' : ''}`}
                  onClick={() => onSelectTab(tab.app.id)}
                  title={tab.app.title}
                >
                  <span className="tool-tab-icon">
                    {renderIcon(tab.app.iconName, 13)}
                  </span>
                  <span className="tool-tab-title">{tab.app.title}</span>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onCloseTab(tab.app.id);
                    }}
                    className="tool-tab-close"
                    title={`Close ${tab.app.title}`}
                  >
                    <X size={11} />
                  </button>
                </div>
              );
            })}
          </div>

          {/* Quick Toolbar */}
          <div className="tool-actions">
            <button
              onClick={() => {
                setFullscreenTabs((prev) => ({ ...prev, [targetApp.id]: false }));
                setScrollCollapsedTabs((prev) => ({ ...prev, [targetApp.id]: false }));
                onReloadTab(targetApp.id);
              }}
              className="tool-nav-btn tool-action-btn"
              title="Reload Tool"
            >
              <RotateCw size={14} />
            </button>
            <button
              type="button"
              onClick={() => {
                const appBridge = (window as any).AndroidAppBridge || (window as any).IOSAppBridge;
                if (appBridge && typeof appBridge.openExternalUrl === 'function') {
                  appBridge.openExternalUrl(targetApp.url);
                } else {
                  window.open(targetApp.url, '_blank', 'noopener,noreferrer');
                }
              }}
              className="tool-nav-btn tool-action-btn"
              title="Open in External Browser"
            >
              <ExternalLink size={14} />
            </button>
            <button
              onClick={() => {
                setFullscreenTabs((prev) => {
                  const next = { ...prev };
                  delete next[targetApp.id];
                  return next;
                });
                onCloseTab(targetApp.id);
              }}
              className="tool-nav-btn tool-close-btn"
              title="Close Tool"
            >
              <X size={15} />
            </button>
          </div>
        </div>
      </header>

      {/* Edge-to-Edge Frames Canvas */}
      <main ref={canvasRef} className="tool-frames-canvas">
        {tabs.map((tab) => {
          const isCurrentActive = activeTabId === tab.app.id;
          const isDestination = isGestureActive && backGesture?.destinationTabId === tab.app.id;
          const frameUrl = tab.app.previewUrl || tab.app.url;

          let layerStyle: React.CSSProperties = { display: 'none' };
          if (isCurrentActive) {
            layerStyle = {
              display: 'block',
              zIndex: 5,
              ...(isGestureActive && !isTargetHome
                ? {
                    transform: `scale(${1 - progress * 0.07}) translateX(${progress * 36 * translateXSign}px)`,
                    borderRadius: `${Math.round(progress * 24)}px`,
                    boxShadow: `0 16px 48px rgba(0, 0, 0, ${0.15 + progress * 0.35})`,
                    overflow: 'hidden',
                    transition: progress === 0 ? 'transform 0.25s cubic-bezier(0.2, 0, 0, 1), border-radius 0.25s ease' : 'none',
                    willChange: 'transform, border-radius',
                  }
                : {
                    transform: 'none',
                    borderRadius: '0px',
                    transition: 'transform 0.25s cubic-bezier(0.2, 0, 0, 1), border-radius 0.25s ease',
                  }),
            };
          } else if (isDestination) {
            // Preview destination tool underneath during predictive back gesture!
            layerStyle = {
              display: 'block',
              zIndex: 1,
              transform: `scale(${0.94 + progress * 0.06})`,
              opacity: 0.75 + progress * 0.25,
              transition: progress === 0 ? 'transform 0.25s ease, opacity 0.25s ease' : 'none',
              pointerEvents: 'none',
            };
          }

          return (
            <div
              key={tab.app.id}
              className="tool-frame-layer"
              data-app-id={tab.app.id}
              style={layerStyle}
            >
              <iframe
                key={tab.iframeKey}
                src={frameUrl}
                title={tab.app.title}
                className="tool-webview-iframe"
                style={{
                  pointerEvents: isGestureActive ? 'none' : 'auto',
                }}
                allow="camera; microphone; geolocation; clipboard-write; clipboard-read; vibrate; autoplay"
              />
            </div>
          );
        })}
      </main>
    </div>
  );
};
