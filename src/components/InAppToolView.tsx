import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { StatusBar, Style } from '@capacitor/status-bar';
import { AppItem, BackGestureState } from '../types';
import { 
  ArrowLeft, 
  X, 
  RotateCw, 
  ExternalLink, 
  Camera, 
  Calculator, 
  FileText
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
  const [statusBarTabs, setStatusBarTabs] = useState<Record<string, { color?: string; isDark?: boolean }>>({});
  const navbarRef = useRef<HTMLElement | null>(null);
  const reloadFallbackRef = useRef<number | null>(null);

  const isToolFullscreen = activeTabId !== 'home' && Boolean(fullscreenTabs[activeTabId]);
  const isScrollCollapsed = activeTabId !== 'home' && Boolean(scrollCollapsedTabs[activeTabId]);

  const sendEnvToIframe = useCallback(
    (tabId: string, collapsed: boolean, fullscreen: boolean) => {
      if (tabId === 'home') return;
      const iframe = document.querySelector(
        `.tool-frame-layer[data-app-id="${tabId}"] iframe`
      ) as HTMLIFrameElement | null;
      if (!iframe?.contentWindow) return;

      const navbarEl = navbarRef.current;
      const navbarHeight = navbarEl?.offsetHeight || 0;
      const safeTop = navbarEl ? parseFloat(getComputedStyle(navbarEl).paddingTop) || 0 : 0;
      const barHeight = Math.max(0, navbarHeight - safeTop);

      iframe.contentWindow.postMessage(
        {
          type: 'UTILITIES_ENV',
          safeTop,
          barHeight,
          collapsed: collapsed || fullscreen,
          fullscreen,
        },
        '*'
      );
    },
    []
  );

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
      } else if (event.data?.type === 'UTILITIES_TOPBAR_SYNC') {
        sendEnvToIframe(activeTabId, isScrollCollapsed, isToolFullscreen);
      } else if (event.data?.type === 'UTILITIES_RELOAD_ACK') {
        if (reloadFallbackRef.current !== null) {
          window.clearTimeout(reloadFallbackRef.current);
          reloadFallbackRef.current = null;
        }
      } else if (event.data?.type === 'UTILITIES_STATUSBAR') {
        const color = typeof event.data.color === 'string' ? event.data.color : undefined;
        const isDark = typeof event.data.isDark === 'boolean' ? event.data.isDark : undefined;
        setStatusBarTabs((prev) => ({ ...prev, [activeTabId]: { color, isDark } }));
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [activeTabId, isScrollCollapsed, isToolFullscreen, sendEnvToIframe]);

  // Sync native Android/iOS status bar icon contrast with active embedded app theme
  useEffect(() => {
    if (activeTabId === 'home') return;
    const tabTheme = statusBarTabs[activeTabId];
    if (tabTheme?.isDark === undefined) return;
    if (Capacitor.isNativePlatform()) {
      StatusBar.setStyle({ style: tabTheme.isDark ? Style.Dark : Style.Light }).catch(() => {});
      const themeBridge = (window as any).AndroidThemeBridge || (window as any).IOSThemeBridge;
      if (themeBridge && typeof themeBridge.setSystemBarTheme === 'function') {
        themeBridge.setSystemBarTheme(tabTheme.isDark);
      }
    }
  }, [activeTabId, statusBarTabs]);

  useEffect(() => {
    sendEnvToIframe(activeTabId, isScrollCollapsed, isToolFullscreen);
  }, [activeTabId, isScrollCollapsed, isToolFullscreen, sendEnvToIframe]);

  const activeStatusBarTheme = activeTabId !== 'home' ? statusBarTabs[activeTabId] : undefined;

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
      {/* Blurred Status-Bar Gradient Scrim (reflects scrolling content & active app theme) */}
      <div
        className="tool-statusbar-scrim"
        style={
          activeStatusBarTheme?.color
            ? {
                background: `linear-gradient(to bottom, ${activeStatusBarTheme.color} 0%, transparent 100%)`,
              }
            : undefined
        }
        aria-hidden="true"
      />

      {/* Sleek Top Navigation Bar */}
      <header ref={navbarRef} className="tool-navbar">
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
                const iframe = document.querySelector(
                  `.tool-frame-layer[data-app-id="${targetApp.id}"] iframe`
                ) as HTMLIFrameElement | null;
                if (iframe?.contentWindow) {
                  if (reloadFallbackRef.current !== null) {
                    window.clearTimeout(reloadFallbackRef.current);
                  }
                  reloadFallbackRef.current = window.setTimeout(() => {
                    reloadFallbackRef.current = null;
                    onReloadTab(targetApp.id);
                  }, 180);
                  try {
                    iframe.contentWindow.postMessage({ type: 'UTILITIES_RELOAD' }, '*');
                    return;
                  } catch {}
                }
                onReloadTab(targetApp.id);
              }}
              className="tool-nav-btn tool-action-btn"
              title="Reload Current Page"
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
      <main className="tool-frames-canvas">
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
                onLoad={() => sendEnvToIframe(tab.app.id, isScrollCollapsed, isToolFullscreen)}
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
