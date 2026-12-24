/**
 * 微信内置浏览器引导页
 * 检测到在微信中打开联机对战链接时，引导用户在系统默认浏览器中打开
 */

import React, { useEffect, useRef, useState } from 'react';
import { isIOS, isAndroid, copyLinkForBrowserOpen } from '../utils/wechat';

export interface WeChatGuideProps {
  roomCode: string;
  gameType: 'chess' | 'xiangqi' | 'go' | 'gomoku' | 'guandan';
  onClose?: () => void;
}

export const WeChatGuide: React.FC<WeChatGuideProps> = ({ roomCode, gameType, onClose }) => {
  const [copied, setCopied] = useState(false);
  const [copiedRoom, setCopiedRoom] = useState(false);
  // B-09：统一管理 2s 复位定时器，卸载时清理；fallback 复制期间防重入
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const fallbackBusyRef = useRef(false);

  const scheduleReset = (setter: (v: boolean) => void) => {
    timersRef.current.push(setTimeout(() => setter(false), 2000));
  };

  useEffect(() => () => {
    for (const t of timersRef.current) clearTimeout(t);
    timersRef.current = [];
  }, []);

  useEffect(() => {
    if (!onClose) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const displayRoom = roomCode.replace(/^[CXWG]-/, '');
  const gameName = gameType === 'chess' ? '国际象棋' : gameType === 'xiangqi' ? '中国象棋' : gameType === 'go' ? '围棋' : gameType === 'gomoku' ? '五子棋' : '掼蛋';
  const link = copyLinkForBrowserOpen();

  const copyFallback = (text: string): boolean => {
    if (fallbackBusyRef.current) return false;
    fallbackBusyRef.current = true;
    try {
      const input = document.createElement('input');
      input.value = text;
      document.body.appendChild(input);
      input.select();
      document.execCommand('copy');
      document.body.removeChild(input);
      return true;
    } finally {
      fallbackBusyRef.current = false;
    }
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      scheduleReset(setCopied);
    } catch {
      if (!copyFallback(link)) return;
      setCopied(true);
      scheduleReset(setCopied);
    }
  };

  const copyRoomCode = async () => {
    try {
      await navigator.clipboard.writeText(displayRoom);
      setCopiedRoom(true);
      scheduleReset(setCopiedRoom);
    } catch {
      if (!copyFallback(displayRoom)) return;
      setCopiedRoom(true);
      scheduleReset(setCopiedRoom);
    }
  };

  return (
    <div className="wechat-guide-overlay" role="dialog" aria-modal="true" aria-label="请在浏览器中打开房间链接">
      <div className="wechat-guide-card">
        <div className="wechat-guide-icon">
          {isIOS() ? '🍎' : '🤖'}
        </div>
        <h2 className="wechat-guide-title">请在浏览器中打开</h2>
        <p className="wechat-guide-desc">
          微信内置浏览器不支持联机对战功能<br />
          请按以下步骤在浏览器中打开，即可开始 {gameName} 对弈
        </p>

        <div className="wechat-guide-steps">
          {isIOS() ? (
            <>
              <div className="guide-step">
                <span className="step-num">1</span>
                <span className="step-text">点击右上角 <strong>···</strong> 按钮</span>
              </div>
              <div className="guide-step">
                <span className="step-num">2</span>
                <span className="step-text">选择「<strong>在浏览器中打开</strong>」</span>
              </div>
              <div className="guide-step">
                <span className="step-num">3</span>
                <span className="step-text">在浏览器中自动加入房间</span>
              </div>
            </>
          ) : isAndroid() ? (
            <>
              <div className="guide-step">
                <span className="step-num">1</span>
                <span className="step-text">点击右上角 <strong>···</strong> 按钮</span>
              </div>
              <div className="guide-step">
                <span className="step-num">2</span>
                <span className="step-text">选择「<strong>在浏览器打开</strong>」</span>
              </div>
              <div className="guide-step">
                <span className="step-num">3</span>
                <span className="step-text">在浏览器中自动加入房间</span>
              </div>
            </>
          ) : (
            <>
              <div className="guide-step">
                <span className="step-num">1</span>
                <span className="step-text">复制下方链接</span>
              </div>
              <div className="guide-step">
                <span className="step-num">2</span>
                <span className="step-text">在手机浏览器中粘贴打开</span>
              </div>
              <div className="guide-step">
                <span className="step-num">3</span>
                <span className="step-text">自动加入 {gameName} 房间</span>
              </div>
            </>
          )}
        </div>

        <div className="wechat-guide-info">
          <div className="info-row">
            <span className="info-label">🎯 房间号</span>
            <div className="info-value-group">
              <span className="room-code-big">{displayRoom}</span>
              <button className="mini-copy-btn" onClick={copyRoomCode}>
                {copiedRoom ? '已复制' : '复制'}
              </button>
            </div>
          </div>
          <div className="info-row">
            <span className="info-label">🔗 链接</span>
            <div className="info-value-group">
              <span className="link-text">{link.length > 40 ? link.slice(0, 40) + '...' : link}</span>
              <button className="mini-copy-btn" onClick={copyLink}>
                {copied ? '已复制' : '复制'}
              </button>
            </div>
          </div>
        </div>

        <p className="wechat-guide-tip">
          💡 小提示：也可以直接告诉好友 6 位房间号，在游戏内手动输入加入
        </p>

        {onClose && (
          <button className="wechat-guide-close" onClick={onClose}>
            我知道了
          </button>
        )}
      </div>
    </div>
  );
};
