import { memo } from 'react'
import { blobUrl } from '../lib/images.js'
import ItemView from './ItemView.jsx'
import MapPage from './MapPage.jsx'
import { mapIntersectsPage, mapItemFrame } from '../lib/mapPages.js'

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
  activeImageId,
}) {
  if (!page) return null
  const items = page.items || []
  const pick = (full, small) => (thumbs ? small || full : full)

  return (
    <div className="page-content" data-page-id={page.id}>
      {page.map && <MapPage config={page.map} thumbs={thumbs} />}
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
        if (it.kind === 'map' && !mapIntersectsPage(it)) return null
        const frame = it.kind === 'map' ? mapItemFrame(it) : it
        const zoomable =
          it.kind !== 'text' && it.kind !== 'map' && Boolean(onPhotoClick) && !isPageBackgroundImage(it)
        const ItemContainer = zoomable ? 'button' : 'div'
        return (
          <ItemContainer
            key={it.id}
            className={'page-item' + (zoomable ? ' page-item-zoomable' : '') + (it.spreadDraft ? ' spread-draft-item' : '') +
              (it.id === activeImageId ? ' spread-active-item' : '')}
            style={{
              left: `${frame.x * 100}%`,
              top: `${frame.y * 100}%`,
              width: `${frame.w * 100}%`,
              height: `${frame.h * 100}%`,
              transform: it.rot ? `rotate(${it.rot}deg)` : undefined,
            }}
            data-item-id={it.id}
            data-photo-id={it.kind === 'text' || it.kind === 'map' ? undefined : it.id}
            data-map-group={it.kind === 'map' ? it.groupId : undefined}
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
            {it.kind === 'map' ? (
              <MapPage config={it.map} thumbs={thumbs} />
            ) : it.kind === 'text' ? (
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
    item.kind !== 'text' && item.kind !== 'map' &&
    !item.rot &&
    Math.abs(item.x ?? 0) <= 0.02 &&
    Math.abs(item.y ?? 0) <= 0.02 &&
    (item.w ?? 0) >= 0.9 &&
    (item.h ?? 0) >= 0.9
  )
}
