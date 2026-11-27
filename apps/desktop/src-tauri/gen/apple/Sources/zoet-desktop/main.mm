#include "bindings/bindings.h"

extern "C" void zoet_ios_bootstrap();

int main(int argc, char * argv[]) {
	zoet_ios_bootstrap();
	ffi::start_app();
	return 0;
}
