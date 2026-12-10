/*
 *  Copyright (C) 2022-2026 Sirpdboy <herboy2008@gmail.com>
 *
 *  Licensed to the public under the Apache License 2.0
 */

'use strict';
'require rpc';
'require ui';
'require view';

var callPartExpAutopart = rpc.declare({
	object: 'partexp',
	method: 'autopart',
	params: ['target_function', 'target_disk', 'keep_config', 'format_type']
});

var callPartExpGetLog = rpc.declare({
	object: 'partexp',
	method: 'get_log',
	params: ['position']
});

var callPartExpGetDevices = rpc.declare({
	object: 'partexp',
	method: 'get_devices'
});

var callPartExpGetStatus = rpc.declare({
	object: 'partexp',
	method: 'get_status'
});

var callPartExpSaveConfig = rpc.declare({
	object: 'partexp',
	method: 'save_config',
	params: ['target_function', 'target_disk', 'keep_config', 'format_type']
});

var callSystemReboot = rpc.declare({
	object: 'system',
	method: 'reboot'
});

return view.extend({
	load: function() {
		return Promise.all([
			L.resolveDefault(callPartExpGetDevices(), {}),
			L.resolveDefault(callPartExpGetStatus(), {}),
			L.resolveDefault(callPartExpGetLog('0'), {})
		]);
	},

	render: function(data) {
		var self = this;
		var devResp = data[0] || {};
		var statusResp = data[1] || {};
		var logResp = data[2] || {};

		this.deviceInfo = devResp;
		this.devices = Array.isArray(devResp.devices) ? devResp.devices : [];
		this.savedConfig = devResp.config || {
			target_function: '/opt',
			target_disk: '',
			keep_config: '1',
			format_type: '0'
		};

		this.isRunning = Boolean(statusResp.running);
		this.taskState = statusResp.state || 'idle';
		this.currentProgress = this.isRunning ? 10 : 0;
		this.logPolling = null;
		this.pollErrorCount = 0;
		this.pollingStartTime = 0;
		this.autoSaveTimer = null;

		var styleEl = E('style', {}, [
			'.partexp-banner { padding: 12px 16px; margin: 10px 0 16px; border-radius: 6px; border-left: 4px solid #3b82f6; background: rgba(59, 130, 246, 0.08); line-height: 1.6; }',
			'.partexp-meta { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }',
			'.partexp-pill { display: inline-flex; align-items: center; padding: 2px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; background: rgba(127, 127, 127, 0.14); }',
			'.partexp-pill.is-ok { background: rgba(16, 185, 129, 0.16); color: #059669; }',
			'[data-darkmode="true"] .partexp-pill.is-ok, .dark .partexp-pill.is-ok { color: #34d399; }',
			'.partexp-callout { padding: 10px 14px; margin-top: 8px; border-radius: 6px; font-size: 13px; line-height: 1.5; }',
			'.partexp-callout.warn { border-left: 4px solid #f59e0b; background: rgba(245, 158, 11, 0.12); }',
			'.partexp-callout.info { border-left: 4px solid #10b981; background: rgba(16, 185, 129, 0.10); }',
			'.partexp-disk-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }',
			'.partexp-disk-row select { min-width: 280px; max-width: 100%; }',
			'.partexp-progress-box { margin: 12px 0 4px; padding: 14px 16px; border-radius: 6px; background: rgba(127, 127, 127, 0.08); }',
			'.partexp-progress-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; font-weight: 600; font-size: 13px; }',
			'.partexp-progress-track { width: 100%; height: 18px; background: rgba(127, 127, 127, 0.22); border-radius: 9px; position: relative; overflow: hidden; }',
			'.partexp-progress-fill { height: 100%; width: 0%; background: linear-gradient(90deg, #10b981, #34d399); transition: width 0.35s ease; border-radius: 9px; }',
			'.partexp-progress-fill.is-error { background: linear-gradient(90deg, #ef4444, #f87171); }',
			'.partexp-progress-fill.is-reboot { background: linear-gradient(90deg, #f59e0b, #fbbf24); }',
			'.partexp-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }',
			'.partexp-log-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; }',
			'.partexp-log-view { width: 100%; box-sizing: border-box; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace; font-size: 12.5px; line-height: 1.5; min-height: 280px; padding: 10px 12px; border-radius: 6px; border: 1px solid rgba(127, 127, 127, 0.3); background: rgba(0, 0, 0, 0.04); color: inherit; resize: vertical; white-space: pre-wrap; }',
			'[data-darkmode="true"] .partexp-log-view, .dark .partexp-log-view { background: rgba(0, 0, 0, 0.28); border-color: rgba(255, 255, 255, 0.16); }',
			'.partexp-modal-table { width: 100%; border-collapse: collapse; margin: 10px 0; }',
			'.partexp-modal-table td { padding: 6px 8px; border-bottom: 1px solid rgba(127, 127, 127, 0.2); }',
			'.partexp-modal-table td:first-child { font-weight: 600; width: 36%; }'
		].join('\n'));

		var rootFsLabel = (devResp.rootfs_fstype || _('Unknown')).toUpperCase();
		var sysDiskLabel = devResp.system_disk || _('Not detected');

		var selectFunction = E('select', {
			'class': 'cbi-input-select',
			'id': 'target_function',
			'name': 'target_function'
		}, [
			E('option', { 'value': '/' }, _('Extend root partition online (EXT4 / F2FS / Btrfs /)')),
			E('option', { 'value': '/overlay' }, _('Expand application space overlay (/overlay)')),
			E('option', { 'value': '/opt' }, _('Used as Docker data disk (/opt)')),
			E('option', { 'value': '/mnt' }, _('Normal mount and use by device name (/mnt/sdX)'))
		]);

		var rootCallout = E('div', { 'style': 'display:none;' });

		var selectDisk = E('select', {
			'class': 'cbi-input-select',
			'id': 'target_disk',
			'name': 'target_disk'
		});

		var refreshDiskBtn = E('button', {
			'type': 'button',
			'class': 'btn cbi-button',
			'click': function(ev) {
				ev.preventDefault();
				self.refreshDevices(true);
			}
		}, _('Refresh devices'));

		var keepCheckbox = E('input', {
			'type': 'checkbox',
			'class': 'cbi-input-checkbox',
			'id': 'keep_config',
			'name': 'keep_config',
			'value': '1'
		});

		var keepDescLabel = E('label', {
			'for': 'keep_config',
			'style': 'margin-left: 6px;'
		}, _('Tick to retain existing configuration and data'));

		var selectFormat = E('select', {
			'class': 'cbi-input-select',
			'id': 'format_type',
			'name': 'format_type'
		}, [
			E('option', { 'value': '0' }, _('No formatting required')),
			E('option', { 'value': 'ext4' }, _('Linux system partition (EXT4)')),
			E('option', { 'value': 'f2fs' }, _('Flash-friendly file system (F2FS)')),
			E('option', { 'value': 'btrfs' }, _('Large capacity storage devices (Btrfs)')),
			E('option', { 'value': 'ntfs' }, _('Windows system partition (NTFS)'))
		]);

		var executeBtn = E('button', {
			'type': 'button',
			'class': 'btn cbi-button cbi-button-apply',
			'id': 'execute-btn',
			'click': function(ev) {
				ev.preventDefault();
				self.confirmAndExecute();
			}
		}, _('Click to execute'));

		var rebootBtn = E('button', {
			'type': 'button',
			'class': 'btn cbi-button cbi-button-action important',
			'style': (this.taskState === 'need_reboot' && !this.isRunning) ? '' : 'display:none;',
			'click': function(ev) {
				ev.preventDefault();
				self.confirmReboot();
			}
		}, _('Reboot now'));

		var progressStatusEl = E('span', {}, _('Ready'));
		var progressPercentEl = E('span', {}, '0%');
		var progressFillEl = E('div', { 'class': 'partexp-progress-fill' });
		var progressBoxEl = E('div', {
			'class': 'partexp-progress-box',
			'style': this.isRunning ? '' : 'display:none;'
		}, [
			E('div', { 'class': 'partexp-progress-head' }, [progressStatusEl, progressPercentEl]),
			E('div', { 'class': 'partexp-progress-track' }, [progressFillEl])
		]);

		var rowDisk = E('div', { 'class': 'cbi-value' }, [
			E('label', { 'class': 'cbi-value-title', 'for': 'target_disk' }, _('Destination hard disk')),
			E('div', { 'class': 'cbi-value-field' }, [
				E('div', { 'class': 'partexp-disk-row' }, [selectDisk, refreshDiskBtn]),
				E('div', { 'class': 'cbi-value-description' }, _('Select the target disk device to operate on (system boot partitions are automatically protected)'))
			])
		]);

		var rowKeep = E('div', { 'class': 'cbi-value' }, [
			E('label', { 'class': 'cbi-value-title', 'for': 'keep_config' }, _('Keep configuration')),
			E('div', { 'class': 'cbi-value-field' }, [keepCheckbox, keepDescLabel])
		]);

		var rowFormat = E('div', { 'class': 'cbi-value' }, [
			E('label', { 'class': 'cbi-value-title', 'for': 'format_type' }, _('Format system type')),
			E('div', { 'class': 'cbi-value-field' }, [
				selectFormat,
				E('div', { 'class': 'cbi-value-description' }, _('Newly created blank partitions will be formatted as EXT4 automatically if no format is specified'))
			])
		]);

		var rowExecute = E('div', { 'class': 'cbi-value cbi-value-last' }, [
			E('label', { 'class': 'cbi-value-title' }, _('Perform operation')),
			E('div', { 'class': 'cbi-value-field' }, [
				E('div', { 'class': 'partexp-actions' }, [executeBtn, rebootBtn]),
				progressBoxEl
			])
		]);

		var logTextarea = E('textarea', {
			'id': 'log-view',
			'class': 'partexp-log-view',
			'readonly': 'readonly',
			'rows': '15',
			'placeholder': _('No operation logs yet.')
		});

		var clearLogBtn = E('button', {
			'type': 'button',
			'class': 'btn cbi-button',
			'click': function(ev) {
				ev.preventDefault();
				logTextarea.value = '';
			}
		}, _('Clear log view'));

		var sysDiskPill = E('span', { 'class': 'partexp-pill' }, _('System Disk: %s').format(sysDiskLabel));
		var rootFsPill = E('span', { 'class': 'partexp-pill is-ok' }, _('Root Filesystem: %s').format(rootFsLabel));

		var container = E('div', { 'class': 'cbi-map partexp-wrap' }, [
			styleEl,
			E('h2', { 'name': 'content' }, _('One-click Partition Expansion & Mounting Tool')),
			E('div', { 'class': 'partexp-banner' }, [
				E('div', {}, _('Automatically partition, format, migrate data, and configure persistent fstab mounting on OpenWrt.')),
				E('div', {}, [
					_('Project documentation:'),
					' ',
					E('a', {
						'href': 'https://github.com/sirpdboy/luci-app-partexp',
						'target': '_blank',
						'rel': 'noopener noreferrer'
					}, 'GitHub @sirpdboy/luci-app-partexp')
				]),
				E('div', { 'class': 'partexp-meta' }, [rootFsPill, sysDiskPill])
			]),
			E('div', { 'class': 'cbi-section cbi-section-node' }, [
				E('div', { 'class': 'cbi-value' }, [
					E('label', { 'class': 'cbi-value-title', 'for': 'target_function' }, _('Select function')),
					E('div', { 'class': 'cbi-value-field' }, [
						selectFunction,
						E('div', { 'class': 'cbi-value-description' }, _('Select the expansion or mounting target')),
						rootCallout
					])
				]),
				rowDisk,
				rowKeep,
				rowFormat,
				rowExecute
			]),
			E('div', { 'class': 'cbi-section', 'style': 'padding: 14px 18px;' }, [
				E('div', { 'class': 'partexp-log-header' }, [
					E('strong', {}, _('Operation Log')),
					clearLogBtn
				]),
				logTextarea
			])
		]);

		this.container = container;
		this.dom = {
			targetFunction: selectFunction,
			targetDisk: selectDisk,
			refreshDiskBtn: refreshDiskBtn,
			keepConfig: keepCheckbox,
			keepDescLabel: keepDescLabel,
			formatType: selectFormat,
			executeBtn: executeBtn,
			rebootBtn: rebootBtn,
			progressBox: progressBoxEl,
			progressFill: progressFillEl,
			progressStatus: progressStatusEl,
			progressPercent: progressPercentEl,
			rootCallout: rootCallout,
			rowDisk: rowDisk,
			rowKeep: rowKeep,
			rowFormat: rowFormat,
			logView: logTextarea,
			sysDiskPill: sysDiskPill,
			rootFsPill: rootFsPill
		};

		this.populateDiskOptions(this.devices, this.savedConfig.target_disk);
		selectFunction.value = this.savedConfig.target_function || '/opt';
		if (!selectFunction.value)
			selectFunction.value = '/opt';

		keepCheckbox.checked = (this.savedConfig.keep_config !== '0');
		selectFormat.value = this.savedConfig.format_type || '0';
		if (!selectFormat.value)
			selectFormat.value = '0';

		selectFunction.addEventListener('change', function() {
			self.updateFormVisibility();
			self.scheduleAutoSave();
		});
		selectDisk.addEventListener('change', function() {
			self.scheduleAutoSave();
		});
		selectFormat.addEventListener('change', function() {
			self.scheduleAutoSave();
		});
		keepCheckbox.addEventListener('change', function() {
			self.scheduleAutoSave();
		});

		this.updateFormVisibility();

		if (logResp && logResp.log) {
			var initialLog = String(logResp.log).trim();
			if (initialLog) {
				logTextarea.value = initialLog;
				this.scrollLogToBottom();
				this.parseAndUpdateProgress(initialLog, logResp.state || this.taskState);
			}
		}

		if (this.isRunning) {
			this.setRunningUI(true);
			this.startLogPolling();
		} else if (this.taskState === 'need_reboot') {
			this.dom.progressBox.style.display = '';
			this.setProgress(100, _('Expansion completed - reboot required to take effect'), 'is-reboot');
		}

		return container;
	},

	formatDiskLabel: function(device) {
		var sizeText = device.size_human || (device.size + ' MB');
		var parts = [device.name, '(' + device.dev + ', ' + sizeText];
		if (device.model)
			parts.push('- ' + device.model);
		parts[parts.length - 1] += ')';

		var tags = [];
		if (device.is_system)
			tags.push(_('System Disk'));
		if (typeof device.free_mb === 'number' && device.free_mb >= 64)
			tags.push(_('Unallocated: %s').format(device.free_human || (device.free_mb + ' MB')));

		if (tags.length > 0)
			parts.push('[' + tags.join(' · ') + ']');

		return parts.join(' ');
	},

	populateDiskOptions: function(devices, preferredDisk) {
		var select = this.dom.targetDisk;
		select.innerHTML = '';

		if (!devices || devices.length === 0) {
			var emptyOpt = E('option', {
				'value': '',
				'disabled': 'disabled',
				'selected': 'selected'
			}, _('No available disk devices found'));
			select.appendChild(emptyOpt);
			return;
		}

		var hasPreferred = false;
		var firstNonSys = '';

		devices.forEach(function(dev) {
			if (preferredDisk && dev.name === preferredDisk)
				hasPreferred = true;
			if (!dev.is_system && !firstNonSys)
				firstNonSys = dev.name;

			var opt = E('option', { 'value': dev.name }, this.formatDiskLabel(dev));
			select.appendChild(opt);
		}, this);

		if (hasPreferred)
			select.value = preferredDisk;
		else if (firstNonSys)
			select.value = firstNonSys;
		else
			select.value = devices[0].name;
	},

	refreshDevices: function(notifyUser) {
		var self = this;
		var currentSelected = this.dom.targetDisk.value || this.savedConfig.target_disk;
		this.dom.refreshDiskBtn.disabled = true;

		return callPartExpGetDevices().then(function(resp) {
			self.dom.refreshDiskBtn.disabled = false;
			if (!resp)
				throw new Error(_('Empty response'));

			self.deviceInfo = resp;
			self.devices = Array.isArray(resp.devices) ? resp.devices : [];
			self.populateDiskOptions(self.devices, currentSelected);

			var rootFsLabel = (resp.rootfs_fstype || _('Unknown')).toUpperCase();
			var sysDiskLabel = resp.system_disk || _('Not detected');
			self.dom.rootFsPill.textContent = _('Root Filesystem: %s').format(rootFsLabel);
			self.dom.sysDiskPill.textContent = _('System Disk: %s').format(sysDiskLabel);

			self.updateFormVisibility();

			if (notifyUser) {
				ui.addNotification(null, E('p', _('Device list refreshed (%d disk(s) detected)').format(self.devices.length)), 'info');
			}
		}).catch(function(err) {
			self.dom.refreshDiskBtn.disabled = false;
			ui.addNotification(null, E('p', _('Failed to load devices: %s').format(err.message || _('Unknown error'))), 'danger');
		});
	},

	updateFormVisibility: function() {
		var self = this;
		var func = this.dom.targetFunction.value;
		var canExpandRoot = Boolean(this.deviceInfo && this.deviceInfo.can_expand_root);
		var rootFsType = (this.deviceInfo && this.deviceInfo.rootfs_fstype) || '';

		if (func === '/') {
			this.dom.rowDisk.style.display = 'none';
			this.dom.rowFormat.style.display = 'none';
			this.dom.rowKeep.style.display = 'none';

			this.dom.rootCallout.innerHTML = '';
			if (!canExpandRoot && rootFsType === 'overlay') {
				this.dom.rootCallout.className = 'partexp-callout warn';
				this.dom.rootCallout.style.display = '';
				this.dom.rootCallout.appendChild(E('div', {}, _('Current firmware uses SquashFS + OverlayFS (read-only /rom). Root directory (/) cannot be expanded directly; please use "Expand application space overlay (/overlay)" instead.')));
				this.dom.rootCallout.appendChild(E('button', {
					'type': 'button',
					'class': 'btn cbi-button cbi-button-action',
					'style': 'margin-top: 8px;',
					'click': function(ev) {
						ev.preventDefault();
						self.dom.targetFunction.value = '/overlay';
						self.updateFormVisibility();
						self.scheduleAutoSave();
					}
				}, _('Switch to /overlay expansion')));
				if (!this.isRunning)
					this.dom.executeBtn.disabled = true;
			} else {
				this.dom.rootCallout.className = 'partexp-callout info';
				this.dom.rootCallout.style.display = '';
				this.dom.rootCallout.textContent = _('Online lossless root expansion resizes the boot partition (%s) to 100%% of unallocated space and preserves all settings automatically.').format(this.deviceInfo.system_disk || '/dev/root');
				if (!this.isRunning)
					this.dom.executeBtn.disabled = false;
			}
		} else if (func === '/overlay') {
			this.dom.rowDisk.style.display = '';
			this.dom.rowFormat.style.display = 'none';
			this.dom.rowKeep.style.display = '';
			this.dom.keepDescLabel.textContent = _('Tick to migrate existing OpenWrt settings and installed packages to the new /overlay');
			this.dom.rootCallout.className = 'partexp-callout info';
			this.dom.rootCallout.style.display = '';
			this.dom.rootCallout.textContent = _('The target partition will be formatted as EXT4 automatically and configured as extroot (/overlay). A reboot is required after completion.');
			if (!this.isRunning)
				this.dom.executeBtn.disabled = (this.devices.length === 0);
		} else if (func === '/opt') {
			this.dom.rowDisk.style.display = '';
			this.dom.rowFormat.style.display = '';
			this.dom.rowKeep.style.display = '';
			this.dom.keepDescLabel.textContent = _('Tick to migrate existing files in /opt (if any) before mounting the new disk');
			this.dom.rootCallout.style.display = 'none';
			if (!this.isRunning)
				this.dom.executeBtn.disabled = (this.devices.length === 0);
		} else {
			this.dom.rowDisk.style.display = '';
			this.dom.rowFormat.style.display = '';
			this.dom.rowKeep.style.display = 'none';
			this.dom.rootCallout.style.display = 'none';
			if (!this.isRunning)
				this.dom.executeBtn.disabled = (this.devices.length === 0);
		}
	},

	scheduleAutoSave: function() {
		var self = this;
		if (this.autoSaveTimer)
			clearTimeout(this.autoSaveTimer);

		this.autoSaveTimer = setTimeout(function() {
			self.autoSaveTimer = null;
			self.saveCurrentConfig();
		}, 600);
	},

	getCurrentFormValues: function() {
		return {
			target_function: this.dom.targetFunction.value || '/opt',
			target_disk: this.dom.targetDisk.value || '',
			keep_config: this.dom.keepConfig.checked ? '1' : '0',
			format_type: this.dom.formatType.value || '0'
		};
	},

	saveCurrentConfig: function() {
		var vals = this.getCurrentFormValues();
		return callPartExpSaveConfig(
			vals.target_function,
			vals.target_disk,
			vals.keep_config,
			vals.format_type
		).catch(function() {
			return null;
		});
	},

	confirmAndExecute: function() {
		var self = this;
		if (this.isRunning)
			return;

		if (this.autoSaveTimer) {
			clearTimeout(this.autoSaveTimer);
			this.autoSaveTimer = null;
		}

		var vals = this.getCurrentFormValues();
		if (vals.target_function !== '/' && !vals.target_disk) {
			ui.addNotification(null, E('p', _('Please select a target disk')), 'danger');
			return;
		}

		var selectedDevObj = null;
		for (var i = 0; i < this.devices.length; i++) {
			if (this.devices[i].name === vals.target_disk) {
				selectedDevObj = this.devices[i];
				break;
			}
		}

		var rows = [
			[_('Function'), this.getFunctionDescription(vals.target_function)]
		];

		if (vals.target_function === '/') {
			rows.push([_('Target Disk'), this.deviceInfo.system_disk || '/dev/root']);
			rows.push([_('Keep configuration'), _('Yes (lossless online resize)')]);
		} else {
			rows.push([_('Target Disk'), selectedDevObj ? this.formatDiskLabel(selectedDevObj) : ('/dev/' + vals.target_disk)]);
			if (vals.target_function === '/overlay') {
				rows.push([_('Format Type'), 'EXT4 (' + _('Automatic') + ')']);
				rows.push([_('Keep configuration'), vals.keep_config === '1' ? _('Yes') : _('No (clean reset)')]);
			} else {
				rows.push([_('Format Type'), this.getFormatTypeDescription(vals.format_type)]);
				if (vals.target_function === '/opt')
					rows.push([_('Migrate /opt data'), vals.keep_config === '1' ? _('Yes') : _('No')]);
			}
		}

		var willFormat = (vals.target_function === '/overlay') ||
			(vals.target_function !== '/' && vals.format_type !== '0');

		var tableEl = E('table', { 'class': 'partexp-modal-table' },
			rows.map(function(r) {
				return E('tr', {}, [
					E('td', {}, r[0]),
					E('td', {}, r[1])
				]);
			})
		);

		var modalBody = [
			E('p', {}, _('Are you sure you want to execute this partition operation?')),
			tableEl
		];

		if (willFormat) {
			modalBody.push(E('div', { 'class': 'alert-message warning' },
				_('Warning: Formatting will erase existing data on the target partition. System boot and active root partitions remain protected.')));
		}

		modalBody.push(E('div', { 'class': 'right', 'style': 'margin-top: 14px;' }, [
			E('button', {
				'type': 'button',
				'class': 'btn',
				'click': ui.hideModal
			}, _('Cancel')),
			' ',
			E('button', {
				'type': 'button',
				'class': 'btn cbi-button cbi-button-apply important',
				'click': function() {
					ui.hideModal();
					self.startExecution(vals);
				}
			}, _('Confirm & Execute'))
		]));

		ui.showModal(_('Confirm Partition Operation'), modalBody);
	},

	startExecution: function(vals) {
		var self = this;

		this.isRunning = true;
		this.taskState = 'running';
		this.currentProgress = 5;
		this.dom.rebootBtn.style.display = 'none';
		this.dom.logView.value = _('Starting operation...');
		this.setRunningUI(true);
		this.setProgress(5, _('Starting operation...'), '');

		callPartExpAutopart(
			vals.target_function,
			vals.target_disk,
			vals.keep_config,
			vals.format_type
		).then(function(resp) {
			if (resp && resp.success) {
				self.setProgress(10, _('Operation started, reading live logs...'), '');
				self.startLogPolling();
			} else {
				var msg = (resp && (resp.message || resp.error)) ? _(resp.message || resp.error) : _('Operation failed to start');
				self.handleExecutionFailure(msg);
			}
		}).catch(function(err) {
			self.handleExecutionFailure(_('RPC request failed: %s').format(err.message || _('Unknown error')));
		});
	},

	handleExecutionFailure: function(msg) {
		this.isRunning = false;
		this.taskState = 'error';
		this.stopLogPolling();
		this.setRunningUI(false);
		this.setProgress(100, msg, 'is-error');
		this.dom.logView.value = (this.dom.logView.value ? this.dom.logView.value + '\n' : '') + msg;
		this.scrollLogToBottom();
		ui.addNotification(null, E('p', msg), 'danger');
	},

	setRunningUI: function(running) {
		this.dom.targetFunction.disabled = running;
		this.dom.targetDisk.disabled = running;
		this.dom.refreshDiskBtn.disabled = running;
		this.dom.keepConfig.disabled = running;
		this.dom.formatType.disabled = running;
		this.dom.executeBtn.disabled = running;
		this.dom.executeBtn.textContent = running ? _('Executing...') : _('Click to execute');
		if (running)
			this.dom.progressBox.style.display = '';
		else
			this.updateFormVisibility();
	},

	startLogPolling: function() {
		var self = this;
		this.stopLogPolling();
		this.pollErrorCount = 0;
		this.pollingStartTime = Date.now();

		this.pollOnce();
		this.logPolling = setInterval(function() {
			if (!self.container || !document.body.contains(self.container)) {
				self.stopLogPolling();
				return;
			}
			if (Date.now() - self.pollingStartTime > 20 * 60 * 1000) {
				self.handleExecutionFailure(_('Operation timed out after 20 minutes. Please check system logs.'));
				return;
			}
			self.pollOnce();
		}, 2000);
	},

	pollOnce: function() {
		var self = this;
		if (!this.isRunning) {
			this.stopLogPolling();
			return;
		}

		callPartExpGetLog('0').then(function(resp) {
			if (!resp)
				return;

			self.pollErrorCount = 0;
			var logText = resp.log !== undefined ? String(resp.log).trim() : '';
			if (logText) {
				self.dom.logView.value = logText;
				self.scrollLogToBottom();
			}

			var st = resp.state || (resp.running ? 'running' : 'success');
			self.parseAndUpdateProgress(logText, st);

			if (resp.complete || resp.running === false) {
				self.finishPolling(st);
			}
		}).catch(function() {
			self.pollErrorCount += 1;
			if (self.pollErrorCount > 6) {
				self.handleExecutionFailure(_('Lost connection while polling operation logs. Please refresh the page to check status.'));
			}
		});
	},

	finishPolling: function(finalState) {
		this.stopLogPolling();
		this.isRunning = false;
		this.taskState = finalState;
		this.setRunningUI(false);

		if (finalState === 'error') {
			this.setProgress(100, _('Operation aborted or failed - see log for details'), 'is-error');
		} else if (finalState === 'need_reboot') {
			this.setProgress(100, _('Expansion completed - reboot required to take effect'), 'is-reboot');
			this.dom.rebootBtn.style.display = '';
		} else {
			this.setProgress(100, _('Operation completed successfully'), '');
			this.refreshDevices(false);
		}
	},

	parseAndUpdateProgress: function(logText, state) {
		if (!logText)
			return;

		if (state === 'error') {
			this.setProgress(100, _('Operation aborted or failed - see log for details'), 'is-error');
			return;
		}

		var matches = logText.match(/\[(\d{1,3})%\]/g);
		var pct = this.currentProgress || 10;
		if (matches && matches.length > 0) {
			var lastMatch = matches[matches.length - 1];
			var parsed = parseInt(lastMatch.replace(/[^\d]/g, ''), 10);
			if (!isNaN(parsed))
				pct = Math.max(pct, Math.min(100, parsed));
		}

		var msg = _('Operation in progress...');
		if (pct >= 100)
			msg = (state === 'need_reboot') ? _('Expansion completed - reboot required to take effect') : _('Operation completed successfully');
		else if (pct >= 85)
			msg = _('Migrating data and configuring mount points...');
		else if (pct >= 60)
			msg = _('Formatting and verifying filesystem...');
		else if (pct >= 35)
			msg = _('Creating or adjusting target partition...');
		else if (pct >= 20)
			msg = _('Inspecting disk geometry and partition table...');
		else
			msg = _('Initializing...');

		this.currentProgress = pct;
		this.setProgress(pct, msg, state === 'need_reboot' ? 'is-reboot' : '');
	},

	setProgress: function(percent, message, extraClass) {
		var pct = Math.max(0, Math.min(100, percent));
		this.dom.progressBox.style.display = '';
		this.dom.progressFill.style.width = pct + '%';
		this.dom.progressFill.className = 'partexp-progress-fill' + (extraClass ? ' ' + extraClass : '');
		this.dom.progressPercent.textContent = pct + '%';
		this.dom.progressStatus.textContent = message;
	},

	scrollLogToBottom: function() {
		var el = this.dom.logView;
		if (el)
			el.scrollTop = el.scrollHeight;
	},

	stopLogPolling: function() {
		if (this.logPolling) {
			clearInterval(this.logPolling);
			this.logPolling = null;
		}
	},

	confirmReboot: function() {
		ui.showModal(_('Reboot Device'), [
			E('p', {}, _('Reboot the device now to activate the new /overlay partition?')),
			E('div', { 'class': 'right' }, [
				E('button', { 'type': 'button', 'class': 'btn', 'click': ui.hideModal }, _('Cancel')),
				' ',
				E('button', {
					'type': 'button',
					'class': 'btn cbi-button cbi-button-action important',
					'click': function() {
						ui.hideModal();
						ui.showModal(_('Rebooting...'), [
							E('p', { 'class': 'spinning' }, _('The device is rebooting. Please wait a moment and reconnect...'))
						]);
						callSystemReboot().catch(function() {});
					}
				}, _('Reboot now'))
			])
		]);
	},

	getFunctionDescription: function(func) {
		switch (func) {
			case '/': return _('Extend root partition online (/)');
			case '/overlay': return _('Expand application space overlay (/overlay)');
			case '/opt': return _('Used as Docker data disk (/opt)');
			case '/mnt': return _('Normal mount by device name (/mnt/sdX)');
			default: return func;
		}
	},

	getFormatTypeDescription: function(type) {
		switch (type) {
			case '0': return _('No formatting required');
			case 'ext4': return _('Linux system partition (EXT4)');
			case 'f2fs': return _('Flash-friendly file system (F2FS)');
			case 'btrfs': return _('Large capacity storage devices (Btrfs)');
			case 'ntfs': return _('Windows system partition (NTFS)');
			default: return type;
		}
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});