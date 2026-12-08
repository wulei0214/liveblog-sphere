/**
 * 滚动驱动入场（jbenergies 式）
 *
 * 用法：容器加 ref，元素加 .reveal / .reveal-delay-1~3。
 * 元素进入视口 12% 时加 .is-visible，一次性触发。
 *
 * 子元素动态渲染（如分页加载的卡片）也会被观察：用 MutationObserver 兜底。
 */
import { useEffect, useRef } from 'react';

export function useReveal<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);

  useEffect(() => {
    const root = ref.current;
    if (!root) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            observer.unobserve(entry.target);
          }
        }
      },
      { threshold: 0.12, rootMargin: '0px 0px -8% 0px' }
    );

    // 观察现有 + 动态新增的 .reveal 元素
    const observeAll = () => {
      root.querySelectorAll('.reveal:not(.is-visible)').forEach((el) => {
        if (!el.hasAttribute('data-reveal-observed')) {
          el.setAttribute('data-reveal-observed', '1');
          observer.observe(el);
        }
      });
    };
    observeAll();

    const mutation = new MutationObserver(() => observeAll());
    mutation.observe(root, { childList: true, subtree: true });

    return () => {
      observer.disconnect();
      mutation.disconnect();
    };
  }, []);

  return ref;
}