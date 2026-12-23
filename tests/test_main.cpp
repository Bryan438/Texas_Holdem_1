// run_tests                    runs every test
// run_tests NAME...            only the tests with one of these in their name
// run_tests --except NAME...   all the others
#include <algorithm>
#include <cstdio>
#include <string>
#include <vector>
#include "test_framework.h"
#include "transport.h"

static bool fits(const test_case& t, const std::string& name){
  return std::string(t.name).find(name) != std::string::npos;
}

int main(int argc, char** argv){
  // Whole lines at a time: `make -j4 test` has several of these writing at once.
  setvbuf(stdout, NULL, _IOLBF, 0);
  // Silence the hex dumps of every packet.
  transport::get_instance()->set_verbose(false);

  const std::vector<test_case>& tests = test_registry();
  std::vector<std::string> names(argv + 1, argv + argc);
  bool except = !names.empty() && names[0] == "--except";
  if(except){
    names.erase(names.begin());
  }
  // A name that fits no test is a typo or a renamed test: that must not pass quietly.
  for(const std::string& name : names){
    if(std::none_of(tests.begin(), tests.end(), [&](const test_case& t){ return fits(t, name); })){
      printf("no test has \"%s\" in its name\n", name.c_str());
      return 1;
    }
  }

  int run = 0;
  int failed_tests = 0;
  for(const test_case& t : tests){
    bool named = std::any_of(names.begin(), names.end(), [&](const std::string& name){ return fits(t, name); });
    if(!names.empty() && named == except){
      continue;
    }
    run++;
    int before = test_failures();
    t.fn();
    bool ok = test_failures() == before;
    if(!ok){
      failed_tests++;
    }
    printf("[%s] %s\n", ok ? " OK " : "FAIL", t.name);
  }
  printf("\n%d of %zu tests run, %d failed\n", run, tests.size(), failed_tests);
  return failed_tests == 0 ? 0 : 1;
}
