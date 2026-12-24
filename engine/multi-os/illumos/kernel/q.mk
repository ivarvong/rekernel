# SPDX-License-Identifier: MIT
q-print:
	@$(foreach v,$(Q),echo '$(v)=$(subst ','\'',$($(v)))';)
