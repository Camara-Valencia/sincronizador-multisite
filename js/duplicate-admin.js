/**
 * Sincronizador Multisite - "Duplicar en" (individual y masivo)
 *
 * Individual: acción de fila o meta box del editor → un contenido a un sitio.
 * Masivo: acción en lote "Duplicar / actualizar en…" del listado → los contenidos
 * marcados a un sitio, en lotes de mms_ajax.chunk_size enviados de uno en uno.
 * En ambos casos, si el contenido ya existe en el destino se actualiza.
 */

jQuery(document).ready(function ($) {

    var CHUNK_SIZE = parseInt(mms_ajax.chunk_size, 10) || 5;
    var CHUNK_PAUSE = 400; // ms entre lote y lote
    var bulkRunning = false;
    var bulkStopRequested = false;

    // Acción de fila / meta box
    $(document).on('click', '.mms-duplicate-content', function (e) {
        e.preventDefault();

        showSiteSelector({
            mode: 'single',
            postId: $(this).data('post-id'),
            postType: $(this).data('post-type')
        });
    });

    // Acción masiva del listado
    $(document).on('click', '#doaction, #doaction2', function (e) {
        var select = $(this).attr('id') === 'doaction' ? $('#bulk-action-selector-top') : $('#bulk-action-selector-bottom');
        if (select.val() !== mms_ajax.bulk_action) {
            return;
        }
        e.preventDefault();

        var posts = [];
        $('#the-list input[name="post[]"]:checked').each(function () {
            var id = parseInt($(this).val(), 10);
            var title = $.trim($('#post-' + id).find('.row-title').first().text());
            if (id) {
                posts.push({ id: id, title: title || ('#' + id) });
            }
        });

        if (!posts.length) {
            alert('Selecciona al menos un contenido.');
            return;
        }

        showSiteSelector({ mode: 'bulk', posts: posts });
    });

    // Elegir sitio
    $(document).on('click', '.mms-site-item', function () {
        if ($(this).hasClass('is-disabled')) {
            return;
        }
        $('.mms-site-item').removeClass('selected');
        $(this).addClass('selected');
        $(this).find('input[type="radio"]').prop('checked', true);
    });

    // Confirmar
    $(document).on('click', '.mms-confirm-duplicate', function () {
        var selected = $('.mms-site-item.selected input[type="radio"]');
        var selector = $('.mms-site-selector');
        var opts = selector.data('mms-opts');

        if (!selected.length) {
            alert(mms_ajax.strings.select_site);
            return;
        }

        var siteId = selected.val();
        var siteName = selected.closest('.mms-site-item').find('.mms-site-name').text();

        if (opts.mode === 'bulk') {
            if (!confirm('Se van a duplicar/actualizar ' + opts.posts.length + ' contenido(s) en "' + siteName + '", en lotes de ' + CHUNK_SIZE + '. ¿Continuar?')) {
                return;
            }
            runBulk(opts.posts, siteId, siteName);
        } else {
            duplicateContent(opts.postId, siteId);
        }
    });

    // Cancelar / cerrar
    $(document).on('click', '.mms-cancel-duplicate, .mms-overlay', function () {
        if (bulkRunning) {
            return;
        }
        hideSiteSelector();
    });

    // Detener el masivo (termina el lote en curso)
    $(document).on('click', '.mms-stop-bulk', function () {
        bulkStopRequested = true;
        $(this).prop('disabled', true).text('Deteniendo…');
    });

    // Al terminar el masivo se recarga el listado
    $(document).on('click', '.mms-close-bulk', function () {
        hideSiteSelector();
        window.location.reload();
    });

    window.addEventListener('beforeunload', function (e) {
        if (bulkRunning) {
            e.preventDefault();
            e.returnValue = '';
        }
    });

    function showSiteSelector(opts) {
        var title = opts.mode === 'bulk'
            ? 'Duplicar / actualizar ' + opts.posts.length + ' contenido(s) en otro sitio'
            : 'Duplicar ' + (mms_ajax.type_label || opts.postType) + ' en otro sitio';
        var hint = opts.mode === 'bulk'
            ? 'Los contenidos que ya existan en el sitio elegido se actualizarán (contenido, campos, categorías e imagen). Solo se envían los publicados.'
            : 'Si el contenido ya existe en el sitio elegido, se actualizará.';

        var selector = $(
            '<div class="mms-site-selector">' +
                '<div class="mms-site-selector-header"><h3></h3></div>' +
                '<div class="mms-site-selector-body">' +
                    '<p class="mms-hint"></p>' +
                    '<div class="mms-loading"><div class="spinner is-active"></div><p>Cargando sitios disponibles...</p></div>' +
                    '<div class="mms-site-list" style="display: none;"></div>' +
                    '<div class="mms-bulk-progress" style="display: none;">' +
                        '<p class="mms-bulk-status"></p>' +
                        '<div class="mms-progress-bar"><span></span></div>' +
                        '<ul class="mms-bulk-log"></ul>' +
                    '</div>' +
                '</div>' +
                '<div class="mms-site-selector-footer" style="display: none;">' +
                    '<button type="button" class="button mms-cancel-duplicate">Cancelar</button> ' +
                    '<button type="button" class="button button-primary mms-confirm-duplicate"></button>' +
                '</div>' +
            '</div>'
        );

        selector.find('h3').text(title);
        selector.find('.mms-hint').text(hint);
        selector.find('.mms-confirm-duplicate').text(opts.mode === 'bulk' ? 'Duplicar / actualizar' : 'Duplicar');
        selector.data('mms-opts', opts);

        $('body').append('<div class="mms-overlay"></div>').append(selector);

        loadAvailableSites(opts.mode === 'single' ? opts.postId : 0);
    }

    function loadAvailableSites(postId) {
        // Con post_id el servidor marca los sitios donde ya existe; sin él (masivo), no
        var data = { action: 'get_available_sites', nonce: mms_ajax.nonce };
        if (postId) {
            data.post_id = postId;
        }

        $.ajax({
            url: mms_ajax.ajax_url,
            type: 'POST',
            data: data,
            success: function (response) {
                if (response.success) {
                    displaySites(response.data.sites);
                } else {
                    alert('Error al cargar sitios: ' + response.data);
                    hideSiteSelector();
                }
            },
            error: function () {
                alert('Error de conexión al cargar sitios');
                hideSiteSelector();
            }
        });
    }

    function displaySites(sites) {
        var siteList = $('.mms-site-list');

        if (sites.length === 0) {
            siteList.html('<p>No hay sitios disponibles para duplicar.</p>');
        } else {
            siteList.empty();
            sites.forEach(function (site) {
                var id = 'site_' + parseInt(site.blog_id, 10);
                var item = $('<div class="mms-site-item"></div>');
                var radio = $('<input type="radio" name="target_site">')
                    .attr({ value: site.blog_id, id: id });
                var label = $('<label></label>').attr('for', id)
                    .append($('<span class="mms-site-name"></span>').text(site.blogname))
                    .append($('<span class="mms-site-url"></span>').text(site.domain + site.path));

                if (site.exists) {
                    label.append($('<span class="mms-site-exists"></span>').text('Ya existe: se actualizará'));
                }

                siteList.append(item.append(radio, label));
            });
        }

        $('.mms-loading').hide();
        siteList.show();
        $('.mms-site-selector-footer').show();
    }

    function duplicateContent(postId, targetSiteId) {
        var confirmBtn = $('.mms-confirm-duplicate');
        var originalText = confirmBtn.text();

        confirmBtn.prop('disabled', true).text(mms_ajax.strings.duplicating);

        $.ajax({
            url: mms_ajax.ajax_url,
            type: 'POST',
            data: {
                action: 'duplicate_content_to_site',
                post_id: postId,
                target_site_id: targetSiteId,
                nonce: mms_ajax.nonce
            },
            success: function (response) {
                if (response.success) {
                    showNotice('success', response.data.message);
                    hideSiteSelector();

                    if (response.data.target_site_url && confirm('¿Deseas ver el contenido en el sitio destino?')) {
                        window.open(response.data.target_site_url, '_blank');
                    }
                } else {
                    showNotice('error', response.data);
                }
            },
            error: function () {
                showNotice('error', 'Error de conexión al duplicar contenido');
            },
            complete: function () {
                confirmBtn.prop('disabled', false).text(originalText);
            }
        });
    }

    /**
     * Envía los contenidos en lotes de CHUNK_SIZE, uno detrás de otro (nunca en paralelo).
     */
    function runBulk(posts, siteId, siteName) {
        var chunks = [];
        for (var i = 0; i < posts.length; i += CHUNK_SIZE) {
            chunks.push(posts.slice(i, i + CHUNK_SIZE));
        }

        var counts = { created: 0, updated: 0, skipped: 0, error: 0 };
        var processed = 0;
        var total = posts.length;

        bulkRunning = true;
        bulkStopRequested = false;

        $('.mms-hint, .mms-site-list').hide();
        $('.mms-bulk-progress').show();
        $('.mms-site-selector-footer').html(
            '<button type="button" class="button mms-stop-bulk">Detener</button>'
        );

        updateProgress();
        sendChunk(0);

        function sendChunk(index) {
            if (index >= chunks.length || bulkStopRequested) {
                finish(index < chunks.length);
                return;
            }

            var chunk = chunks[index];
            $('.mms-bulk-status').text(
                'Lote ' + (index + 1) + ' de ' + chunks.length + ' → ' + siteName + ' (' + processed + '/' + total + ')'
            );

            $.ajax({
                url: mms_ajax.ajax_url,
                type: 'POST',
                data: {
                    action: 'mms_bulk_duplicate_chunk',
                    nonce: mms_ajax.nonce,
                    target_site_id: siteId,
                    post_ids: chunk.map(function (p) { return p.id; })
                }
            }).done(function (response) {
                if (response && response.success) {
                    var seen = {};
                    response.data.results.forEach(function (r) {
                        seen[r.post_id] = true;
                        logResult(r);
                    });
                    // Por si el servidor no devolvió alguno
                    chunk.forEach(function (p) {
                        if (!seen[p.id]) {
                            logResult({ post_id: p.id, title: p.title, status: 'error', message: 'Sin respuesta del servidor.' });
                        }
                    });
                } else {
                    var msg = response && response.data ? response.data : 'Respuesta no válida.';
                    chunk.forEach(function (p) {
                        logResult({ post_id: p.id, title: p.title, status: 'error', message: msg });
                    });
                }
            }).fail(function (xhr) {
                var msg = 'Error de conexión' + (xhr && xhr.status ? ' (HTTP ' + xhr.status + ')' : '') + '.';
                chunk.forEach(function (p) {
                    logResult({ post_id: p.id, title: p.title, status: 'error', message: msg });
                });
            }).always(function () {
                setTimeout(function () { sendChunk(index + 1); }, CHUNK_PAUSE);
            });
        }

        function logResult(r) {
            var labels = { created: 'Creado', updated: 'Actualizado', skipped: 'Omitido', error: 'Error' };
            var status = counts.hasOwnProperty(r.status) ? r.status : 'error';
            counts[status]++;
            processed++;

            var li = $('<li></li>').addClass('is-' + status);
            li.append($('<strong></strong>').text(labels[status] + ': '));
            if (r.edit_url) {
                li.append($('<a target="_blank" rel="noopener"></a>').attr('href', r.edit_url).text(r.title));
            } else {
                li.append(document.createTextNode(r.title));
            }
            if (r.message) {
                li.append($('<span class="mms-log-msg"></span>').text(' — ' + r.message));
            }
            $('.mms-bulk-log').append(li).scrollTop(1e9);

            updateProgress();
        }

        function updateProgress() {
            $('.mms-progress-bar span').css('width', (total ? Math.round(processed / total * 100) : 0) + '%');
        }

        function finish(stopped) {
            bulkRunning = false;

            var summary = (stopped ? 'Detenido. ' : 'Terminado. ') +
                counts.created + ' creado(s), ' + counts.updated + ' actualizado(s), ' +
                counts.skipped + ' omitido(s), ' + counts.error + ' error(es)' +
                (stopped ? ' — ' + (total - processed) + ' sin procesar.' : '.');

            $('.mms-bulk-status').text(summary);
            $('.mms-site-selector-footer').html(
                '<button type="button" class="button button-primary mms-close-bulk">Cerrar</button>'
            );
        }
    }

    function hideSiteSelector() {
        $('.mms-overlay').remove();
        $('.mms-site-selector').remove();
    }

    function showNotice(type, message) {
        var noticeClass = type === 'success' ? 'notice-success' : 'notice-error';
        var notice = $('<div class="notice is-dismissible"><p></p></div>').addClass(noticeClass);
        notice.find('p').text(message);

        $('.wrap h1, .wrap .wp-heading-inline').first().after(notice);

        setTimeout(function () {
            notice.fadeOut();
        }, 5000);
    }

});
