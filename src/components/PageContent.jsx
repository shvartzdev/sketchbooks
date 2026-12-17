import { memo } from 'react'
import { blobUrl } from '../lib/images.js'
import ItemView from './ItemView.jsx'

/*
 * Содержимое одной страницы: картинки и подписи. Координаты — доли от размера
 * страницы, поэтому страница одинаково выглядит и в развороте, и в ленте
 * миниатюр, и в редакторе: меняется только размер контейнера.
 *
 * thumbs — режим для ленты и обзора: берём уменьшенные копии, иначе сотня
 * страниц заставит браузер декодировать сотню полноразмерных снимков.
 */
function PageContent({
  page,
  number,
  showNumber = true,
  side = 'right',
  thumbs = false,
  eager = false,
  onPhotoClick,
}) {
  if (!page) return null
  const items = page.items || []
  const pick = (full, small) => (thumbs ? small || full : full)

  return (
    <div className="page-content">
      {page.blob && (
        <img
          className="page-scan"
          src={blobUrl(pick(page.blob, page.thumb))}
          alt=""
          draggable={false}
          decoding="async"
          loading={thumbs && !eager ? 'lazy' : 'eager'}
        />
      )}
      {items.map((it) => {
        const zoomable =
          it.kind !== 'text' && Boolean(onPhotoClick) && !isPageBackgroundImage(it)
        const ItemContainer = zoomable ? 'button' : 'div'
        return (
          <ItemContainer
            key={it.id}
            className={'page-item' + (zoomable ? ' page-item-zoomable' : '')}
            style={{
              left: `${it.x * 100}%`,
              top: `${it.y * 100}%`,
              width: `${it.w * 100}%`,
              height: `${it.h * 100}%`,
              transform: it.rot ? `rotate(${it.rot}deg)` : undefined,
            }}
            data-photo-id={it.kind === 'text' ? undefined : it.id}
            {...(zoomable
              ? {
                  type: 'button',
                  'aria-label': 'Открыть фотографию на весь экран',
                  onClick: (e) => {
                    e.stopPropagation()
                    onPhotoClick(it)
                  },
                }
              : {})}
          >
            {it.kind === 'text' ? (
              <TextBlock item={it} />
            ) : (
              <ItemView item={it} thumbs={thumbs} eager={eager} />
            )}
          </ItemContainer>
        )
      })}
      {showNumber && number != null && (
        <span className={'page-number page-number-' + side}>{number}</span>
      )}
    </div>
  )
}

/*
 * Подпись на странице. Размер шрифта задан долей высоты страницы и считается
 * в единицах контейнера (cqh), поэтому текст уменьшается вместе со страницей —
 * и в ленте миниатюр читается так же, как в развороте, только мельче.
 */
export function TextBlock({ item, fontSize }) {
  return (
    <p
      className={'page-text page-text-' + (item.font || 'serif')}
      style={{
        // в редакторе кегль приходит в пикселях от измеренной страницы,
        // в остальных местах считается от высоты контейнера
        fontSize: fontSize ? `${fontSize}px` : `${(item.size ?? 0.045) * 100}cqh`,
        textAlign: item.align || 'center',
        color: item.color || '#2a241c',
        fontWeight: item.weight || 400,
        fontStyle: item.italic ? 'italic' : undefined,
        letterSpacing: item.tracking ? `${item.tracking}em` : undefined,
      }}
    >
      {item.text}
    </p>
  )
}

export default memo(PageContent)

// Полноформатная картинка — это сама страница, а не отдельное фото поверх неё.
export function isPageBackgroundImage(item) {
  return (
    item.kind !== 'text' &&
    !item.rot &&
    Math.abs(item.x ?? 0) <= 0.02 &&
    Math.abs(item.y ?? 0) <= 0.02 &&
    (item.w ?? 0) >= 0.9 &&
    (item.h ?? 0) >= 0.9
  )
}
